import { expect, test, type Page } from '@playwright/test';
import { mailText, mailTo, signIn, signOut } from './support';

const ownerEmail = process.env.E2E_OWNER_EMAIL ?? '';
const ownerPassword = process.env.E2E_OWNER_PASSWORD ?? '';
const founderPassword = 'Bright minds learn chess daily';

async function emailCode(page: Page, address: string): Promise<string> {
  let code = '';
  await expect
    .poll(
      async () => {
        const message = (await mailTo(page.request, address)).find((item) =>
          item.Subject.startsWith('Your Meeting Scheduler code'),
        );
        if (message) code = (await mailText(page.request, message.ID)).match(/\b\d{6}\b/)?.[0] ?? '';
        return code;
      },
      { timeout: 30_000 },
    )
    .toMatch(/^\d{6}$/);
  return code;
}

test('an organisation registers, waits for approval, opens its booking page, and respects plan limits', async ({
  browser,
}) => {
  test.skip(!ownerEmail || !ownerPassword, 'Set E2E_OWNER_EMAIL and E2E_OWNER_PASSWORD (create-platform-owner)');
  test.setTimeout(240_000);
  const unique = Date.now().toString(36);
  const founderEmail = `founder-${unique}@example.com`;
  const orgName = `Bright Minds ${unique}`;
  const slug = `bright-minds-${unique}`;

  // --- A new organisation registers with an emailed code.
  const founderContext = await browser.newContext();
  const founder = await founderContext.newPage();
  founder.setDefaultNavigationTimeout(90_000);
  await founder.goto('/');
  await founder.getByRole('link', { name: 'Register your organisation' }).click();
  await founder.getByLabel('Your email address').fill(founderEmail);
  await founder.getByRole('button', { name: 'Email me a code' }).click();
  await founder.getByLabel('6-digit code').fill(await emailCode(founder, founderEmail));
  await founder.getByRole('button', { name: 'Confirm email' }).click();

  await founder.getByLabel('Your full name').fill('Meera Iyer');
  await founder.getByLabel('Choose a password').fill(founderPassword);
  await founder.getByLabel('Confirm password').fill(founderPassword);
  await founder.getByLabel('Organisation name').fill(orgName);
  await expect(founder.getByLabel('Web name for your booking page')).toHaveValue(slug);
  await expect(founder.getByText('Available')).toBeVisible();
  await founder.getByLabel('Country').selectOption('IN');
  await founder.getByLabel('Time zone').selectOption('Asia/Kolkata');
  await founder.getByRole('checkbox', { name: /I accept the terms of service/ }).check();
  await founder.getByRole('button', { name: 'Register organisation' }).click();
  await expect(founder.getByText('Waiting for approval')).toBeVisible();
  await expect(founder.getByRole('heading', { name: orgName })).toBeVisible();

  // Its booking page isn't open yet.
  const visitor = await browser.newPage();
  await visitor.goto(`/${slug}/book`);
  await expect(visitor.getByRole('heading', { name: 'This booking page isn’t available' })).toBeVisible({
    timeout: 30_000,
  });

  // --- The platform owner approves it.
  const ownerContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  await signIn(owner, ownerEmail, ownerPassword);
  await expect(owner.getByRole('heading', { name: 'Meeting Scheduler' })).toBeVisible({ timeout: 30_000 });
  await owner.getByRole('link', { name: 'Organisations', exact: true }).click();
  const application = owner.getByRole('article', { name: `Organisation ${orgName}` });
  await expect(application).toContainText(founderEmail);
  await application.getByRole('button', { name: 'Approve' }).click();
  await expect(owner.getByText(`${orgName} approved.`)).toBeVisible();

  // --- The founder is in; the booking page is live.
  await founder.reload();
  await expect(founder.getByRole('navigation', { name: 'Workspace pages' })).toBeVisible({ timeout: 30_000 });
  await founder.getByRole('link', { name: 'Organisation & plan' }).click();
  await expect(founder.getByText(`/${slug}/book`).first()).toBeVisible();
  await visitor.goto(`/${slug}/book`);
  await expect(visitor.getByText(orgName, { exact: true })).toBeVisible({ timeout: 30_000 });

  // --- Free plan: one admin seat, already used by the founder.
  await founder.getByRole('link', { name: 'Team', exact: true }).click();
  await founder.getByLabel('Email to invite').fill(`second-${unique}@example.com`);
  await founder.getByLabel('Role').selectOption('admin');
  await founder.getByRole('button', { name: 'Create invite' }).click();
  await expect(founder.getByText(/no free admin seats/)).toBeVisible();
  await signOut(founder);

  // --- The owner sees the organisation in Insights (counts only) and can download them.
  await owner.getByRole('link', { name: 'Insights', exact: true }).click();
  await expect(owner.getByRole('heading', { name: 'Bookings made per day' })).toBeVisible({ timeout: 30_000 });
  await owner.getByPlaceholder('Search').fill(orgName);
  const row = owner.getByRole('row', { name: new RegExp(orgName) });
  await expect(row).toBeVisible();
  const [download] = await Promise.all([
    owner.waitForEvent('download'),
    owner.getByRole('link', { name: 'Download CSV' }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^meeting-scheduler-organisations-.*\.csv$/);
  await row.getByRole('link', { name: orgName }).click();
  await expect(owner.getByRole('heading', { name: orgName })).toBeVisible();
  await expect(owner.getByText('Admins', { exact: true }).first()).toBeVisible();

  // --- Clean up: suspend, then delete the test organisation.
  await owner.getByRole('link', { name: 'Organisations', exact: true }).click();
  await owner.getByRole('tab', { name: 'Active' }).click();
  const active = owner.getByRole('article', { name: `Organisation ${orgName}` });
  await active.getByRole('button', { name: 'Suspend' }).click();
  await owner.getByLabel('Reason (shown to the organisation)').fill('End-to-end test clean-up');
  await owner.getByRole('button', { name: 'Suspend', exact: true }).last().click();
  await expect(owner.getByText(`${orgName} suspended and signed out.`)).toBeVisible();
  await owner.getByRole('tab', { name: 'Suspended' }).click();
  const suspended = owner.getByRole('article', { name: `Organisation ${orgName}` });
  await suspended.getByRole('button', { name: 'Details' }).click();
  await suspended.getByRole('button', { name: 'Delete permanently' }).click();
  await owner.getByLabel(`Type ${slug} to confirm`).fill(slug);
  await owner.getByRole('button', { name: 'Delete forever' }).click();
  await expect(owner.getByText(`${orgName} deleted.`)).toBeVisible();

  await Promise.all([founderContext.close(), ownerContext.close(), visitor.close()]);
});
