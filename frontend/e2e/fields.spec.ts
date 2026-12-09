import { expect, test } from '@playwright/test';
import { adminEmail, adminPassword, api, createCoach, deactivateUser, signIn } from './support';

const coachPassword = 'Instructor!Test2026';

test('admins define a matching field, coaches get skills, and booking offers only suitable coaches', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const unique = Date.now();
  const fieldName = `Opening ${unique}`;
  const fit = `Sicilian Coach ${unique}`;
  const other = `French Coach ${unique}`;
  const adminContext = await browser.newContext();
  const admin = await adminContext.newPage();
  await signIn(admin, adminEmail, adminPassword);
  await expect(admin.getByRole('navigation', { name: 'Workspace pages' })).toBeVisible({ timeout: 30_000 });
  const coachContext = await browser.newContext();
  const coachIds = [
    await createCoach(admin, adminContext, coachContext, `fit-${unique}@example.com`, fit, coachPassword),
    await createCoach(admin, adminContext, coachContext, `other-${unique}@example.com`, other, coachPassword),
  ];

  // --- The admin builds a choice field that matches clients with coaches.
  await admin.getByRole('link', { name: 'Fields & matching' }).click();
  await admin.getByRole('button', { name: 'Add field' }).click();
  const editor = admin.getByRole('dialog', { name: 'Add a field' });
  await editor.getByLabel('Name').fill(fieldName);
  await editor.getByLabel('Type of answer').selectOption('choice');
  await editor.getByLabel('Option 1').fill(`Sicilian ${unique}`);
  await editor.getByRole('button', { name: 'Add option' }).click();
  await editor.getByLabel('Option 2').fill(`French ${unique}`);
  await editor.getByLabel('Matching').selectOption('includes');
  await editor.getByRole('button', { name: 'Save field' }).click();
  const card = admin.getByRole('article', { name: `Field ${fieldName}` });
  await expect(card).toBeVisible();
  await expect(card.getByText('Matching: coach offers what the client picks')).toBeVisible();

  // --- Skills: one coach through the Team page, the other through the API.
  await admin.getByRole('link', { name: 'Team', exact: true }).click();
  const row = admin.locator('article', { hasText: fit });
  await row.getByRole('button', { name: 'Skills' }).click();
  await row.getByLabel(`Sicilian ${unique}`).check();
  await row.getByRole('button', { name: 'Save skills' }).click();
  await expect(admin.getByText('Skills saved.')).toBeVisible();
  const fields = await api<{ id: string; label: string; options: { id: string; label: string }[] }[]>(
    admin.request,
    adminContext,
    'GET',
    '/api/v1/custom-fields',
  );
  const field = fields.find((item) => item.label === fieldName)!;
  const french = field.options.find((item) => item.label === `French ${unique}`)!.id;
  const coaches = await api<{ id: string; display_name: string }[]>(
    admin.request,
    adminContext,
    'GET',
    '/api/v1/instructors',
  );
  const otherProfile = coaches.find((item) => item.display_name === other)!.id;
  await api(admin.request, adminContext, 'PUT', `/api/v1/instructors/${otherProfile}/custom-values`, {
    values: { [field.id]: [french] },
  });

  // --- A client who plays the Sicilian is only offered the Sicilian coach.
  const visitor = await browser.newPage();
  await visitor.goto('/book-demo');
  await visitor.getByLabel(`Sicilian ${unique}`).check();
  const options = visitor.getByLabel('Available coaches').locator('option');
  await expect.poll(async () => (await options.allTextContents()).join('|')).toContain(fit);
  await expect.poll(async () => (await options.allTextContents()).join('|')).not.toContain(other);

  // --- Admins see every coach, but a mismatch needs a reason.
  await admin.getByRole('link', { name: 'Book a demo' }).click();
  await expect(admin.getByRole('heading', { name: 'Schedule a demo class' })).toBeVisible();
  await admin.getByLabel(`Sicilian ${unique}`).check();
  const staffOptions = admin.getByLabel('Available coaches').locator('option');
  await expect
    .poll(async () => (await staffOptions.allTextContents()).join('|'))
    .toContain(`${other} (doesn’t match the answers)`);
  await admin.getByLabel('Available coaches').selectOption({ label: `${other} (doesn’t match the answers)` });
  await expect(admin.getByText(`${other} doesn’t match these answers`)).toBeVisible();
  await expect(admin.getByText(`${fieldName}: doesn't offer Sicilian ${unique}`)).toBeVisible();
  await expect(admin.getByLabel('Reason to book anyway')).toBeVisible();

  // --- Clean up: archive the field and deactivate the test coaches.
  await api(admin.request, adminContext, 'POST', `/api/v1/custom-fields/${field.id}/archive`);
  for (const id of coachIds) await deactivateUser(admin, adminContext, id);
  await Promise.all([adminContext.close(), coachContext.close(), visitor.close()]);
});
