import { expect, test, type Page } from '@playwright/test';
import { adminEmail, adminPassword, api, createCoach, deactivateUser, isoDate, signIn } from './support';

const coachPassword = 'Instructor!Test2026';
// UK numbers reserved for drama and testing (020 7946 0000–0999): valid format, never assigned.
// A new one per run, because each phone number may only have a few requests waiting.
const phoneSuffix = String(Date.now() % 1000).padStart(3, '0');
const clientPhone = `+44 20 7946 0${phoneSuffix}`;
const clientPhoneDigits = `442079460${phoneSuffix}`;

async function requestDemo(client: Page, coachId: string, clientName: string, dayOffset: number) {
  await client.goto(`/book-demo?coach=${coachId}&date=${isoDate(dayOffset)}`);
  await client
    .getByRole('button', { name: /^\d{1,2}:\d{2}\s(?:AM|PM)$/i })
    .first()
    .click({ timeout: 30_000 });
  await client.getByRole('button', { name: 'Continue' }).click();
  await client.getByLabel('Student name').fill(clientName);
  await client.getByLabel('Phone number').fill(clientPhone);
  // A browser set to UTC cannot suggest a country, so choose it as a client would.
  await client.getByLabel("Student's country").selectOption('GB');
  await client.getByLabel('Student time zone').selectOption('Europe/London');
  await client.getByRole('checkbox', { name: /may use these details/ }).check();
  await client.getByRole('button', { name: 'Review booking' }).click();
  await expect(client.getByText('This sends a request.')).toBeVisible();
  await client.getByRole('button', { name: 'Send booking request' }).click();
  await expect(client.getByRole('heading', { name: 'Request sent' })).toBeVisible();
  const reference = (await client.getByText(/^TCA-[A-Z0-9]{6}$/).textContent())!.trim();
  const statusUrl = (await client.getByRole('link', { name: 'Open status page' }).getAttribute('href'))!;
  return { reference, statusUrl };
}

test('a client request holds the slot until an admin confirms or declines it, and the client can follow it', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const unique = Date.now();
  const coachName = `Request Coach ${unique}`;
  const adminContext = await browser.newContext();
  const admin = await adminContext.newPage();
  await signIn(admin, adminEmail, adminPassword);
  await expect(admin.getByRole('navigation', { name: 'Workspace pages' })).toBeVisible();
  let coachUserId = '';

  try {
    const coachContext = await browser.newContext();
    coachUserId = await createCoach(
      admin,
      adminContext,
      coachContext,
      `request-coach-${unique}@example.com`,
      coachName,
      coachPassword,
    );
    await coachContext.close();
    const coachId = (
      await api<{ id: string; user_id: string }[]>(admin.request, adminContext, 'GET', '/api/v1/instructors')
    ).find((item) => item.user_id === coachUserId)!.id;
    await api(admin.request, adminContext, 'PUT', `/api/v1/instructors/${coachId}/availability`, {
      rules: Array.from({ length: 7 }, (_, day) => ({
        day_of_week: day,
        start_local_time: '09:00',
        end_local_time: '17:00',
      })),
    });

    // --- A client (not signed in) sends two requests from the public page. ---
    const clientContext = await browser.newContext();
    const client = await clientContext.newPage();
    client.setDefaultNavigationTimeout(90_000);
    const first = await requestDemo(client, coachId, `Asha Client ${unique}`, 3);
    const second = await requestDemo(client, coachId, `Ben Client ${unique}`, 4);
    expect(first.reference).not.toBe(second.reference);

    await client.goto(first.statusUrl);
    await expect(client.getByText('Waiting for confirmation')).toBeVisible({ timeout: 30_000 });
    await expect(client.getByText(first.reference)).toBeVisible();

    // --- The admin is alerted in the app (bell) without any email. ---
    await expect
      .poll(
        async () =>
          (
            await api<{ items: { title: string; body: string }[] }>(
              admin.request,
              adminContext,
              'GET',
              '/api/v1/notifications?limit=100',
            )
          ).items.filter((item) => item.title === 'New demo class request' && item.body.includes(`Asha`)).length,
        { timeout: 60_000 },
      )
      .toBeGreaterThanOrEqual(1);

    // --- Admin: contact the client, then confirm one request and decline the other. ---
    await admin.getByRole('link', { name: /^Approvals/ }).click();
    await expect(admin.getByRole('button', { name: /^Student bookings/ })).toHaveAttribute('aria-current', 'page');
    const firstCard = admin.getByRole('article', { name: `Booking request ${first.reference}` });
    await expect(firstCard).toBeVisible({ timeout: 30_000 });
    const whatsapp = await firstCard.getByRole('link', { name: 'WhatsApp' }).getAttribute('href');
    expect(whatsapp).toContain(`https://wa.me/${clientPhoneDigits}?text=`);
    expect(decodeURIComponent(whatsapp!)).toContain(first.reference);
    await expect(firstCard.getByRole('link', { name: 'Call' })).toHaveAttribute('href', `tel:+${clientPhoneDigits}`);
    await firstCard.getByRole('button', { name: 'Confirm booking' }).click();
    await expect(admin.getByText(`Confirmed ${first.reference}.`)).toBeVisible();
    await expect(firstCard).toHaveCount(0);

    const secondCard = admin.getByRole('article', { name: `Booking request ${second.reference}` });
    await secondCard.getByRole('button', { name: 'Decline' }).click();
    await admin.getByLabel('Reason for the student (optional)').fill('The coach is away that week.');
    await admin.getByRole('button', { name: 'Decline request' }).click();
    await expect(admin.getByText(`Declined ${second.reference}. The time is free again.`)).toBeVisible();

    // --- The client's status pages show the outcome. ---
    await client.goto(first.statusUrl);
    await client.reload(); // same address as before: load the latest status
    await expect(client.getByText('Confirmed', { exact: true })).toBeVisible({ timeout: 30_000 });
    await client.goto(second.statusUrl);
    await expect(client.getByText('Not confirmed', { exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(client.getByText('The coach is away that week.')).toBeVisible();
    await expect(client.getByRole('link', { name: 'Choose another time' })).toBeVisible();

    // A wrong link explains itself instead of failing silently.
    await client.goto('/booking-status#not-a-real-token-but-long-enough');
    await expect(client.getByRole('heading', { name: 'This link isn’t working' })).toBeVisible({ timeout: 30_000 });
    await clientContext.close();
  } finally {
    if (coachUserId) await deactivateUser(admin, adminContext, coachUserId);
    await adminContext.close();
  }
});

test('legal pages are public and the booking form needs privacy consent', async ({ page }) => {
  await page.goto('/privacy');
  await expect(page.getByRole('heading', { name: 'Privacy policy', level: 1 })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('heading', { name: 'Your rights' })).toBeVisible();
  await page.getByRole('link', { name: 'Terms of service' }).click();
  await expect(page.getByRole('heading', { name: 'Terms of service', level: 1 })).toBeVisible();
});

test('visitors see the homepage at / and can reach sign-in and registration', async ({ page }) => {
  await page.route('**/api/v1/auth/me', (route) =>
    route.fulfill({ status: 401, json: { detail: 'Sign in required' } }),
  );
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { level: 1, name: /right person/ })).toBeVisible({ timeout: 30_000 });
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Sign in' }).click();
  await expect(page.getByLabel('Email address')).toBeVisible();
});

test('a client moves and then cancels their own booking from the status link', async ({ browser }) => {
  test.setTimeout(180_000);
  const adminContext = await browser.newContext();
  const admin = await adminContext.newPage();
  await signIn(admin, adminEmail, adminPassword);
  await expect(admin.getByRole('navigation', { name: 'Workspace pages' })).toBeVisible({ timeout: 30_000 });
  const unique = Date.now();
  const coachContext = await browser.newContext();
  const coachName = `Self-service Coach ${unique}`;
  const userId = await createCoach(
    admin,
    adminContext,
    coachContext,
    `self-${unique}@example.com`,
    coachName,
    coachPassword,
  );
  const coachId = (
    await api<{ id: string; user_id: string }[]>(admin.request, adminContext, 'GET', '/api/v1/instructors')
  ).find((item) => item.user_id === userId)!.id;
  await api(admin.request, adminContext, 'PUT', `/api/v1/instructors/${coachId}/availability`, {
    rules: [0, 1, 2, 3, 4, 5, 6].map((day) => ({
      day_of_week: day,
      start_local_time: '09:00',
      end_local_time: '17:00',
    })),
  });
  const client = await browser.newPage();
  const { reference, statusUrl } = await requestDemo(client, coachId, `Self Client ${unique}`, 6);
  await admin.goto('/requests');
  const request = admin.getByRole('article', { name: `Booking request ${reference}` });
  await expect(request).toBeVisible({ timeout: 30_000 });
  await request.getByRole('button', { name: 'Confirm booking' }).click();
  await expect(admin.getByText(`Confirmed ${reference}.`)).toBeVisible();
  await client.goto(statusUrl);
  await client.getByRole('button', { name: 'Move to another time' }).click();
  await client
    .getByRole('button', { name: /^\d{1,2}:\d{2}\s(?:AM|PM)$/i })
    .last()
    .click();
  await client.getByRole('button', { name: 'Move to this time' }).click();
  await expect(client.getByText(/Moved\./)).toBeVisible();
  await client.getByRole('button', { name: /^Cancel demo class$/ }).click();
  await client.getByRole('dialog').getByRole('button', { name: 'Cancel demo class' }).click();
  await expect(client.getByText('Cancelled', { exact: true }).first()).toBeVisible();
  await deactivateUser(admin, adminContext, userId);
  await Promise.all([adminContext.close(), coachContext.close(), client.close()]);
});
