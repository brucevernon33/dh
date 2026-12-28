import { expect, test } from '@playwright/test';
import { examine, grantRole, join, newPerson, open, setUpAuthenticator } from './helpers';

test('an owner invites a member, changes the role and removes the member', async ({
  browser,
  page,
}) => {
  test.setTimeout(120_000);
  const guest = await (await browser.newContext()).newPage();
  const guestPerson = newPerson('Gita Guest');
  await Promise.all([join(page, newPerson('Olga Owner')), join(guest, guestPerson)]);

  await open(page, '/organisations/new');
  await page.getByLabel('Legal name').fill('Acme Works');
  await page.getByRole('button', { name: 'Add organisation' }).click();
  await page.getByRole('button', { name: 'Invite a member' }).click();
  await page.getByLabel('Email address').fill(guestPerson.email);
  await page.getByRole('combobox', { name: 'Role' }).selectOption('poster');
  await page.getByRole('button', { name: 'Send invitation' }).click();
  await expect(page.getByRole('heading', { name: 'Open invitations' })).toBeVisible();
  await examine(page, new URL(page.url()).pathname);

  await examine(guest, '/organisations');
  await guest.getByRole('button', { name: 'Accept Acme Works' }).click();
  await guest.getByRole('button', { name: 'Accept invitation' }).click();
  await expect(guest.getByText('you are poster')).toBeVisible();

  await open(page, new URL(page.url()).pathname);
  await page.getByRole('button', { name: 'Change role of Gita Guest' }).click();
  await page.getByRole('combobox', { name: 'Role' }).selectOption('buyer');
  await page.getByRole('button', { name: 'Save role' }).click();
  await page.getByRole('button', { name: 'Set budget of Gita Guest' }).click();
  await page.getByLabel(/^Budget for each month/).fill('5000');
  await page.getByRole('button', { name: 'Save budget' }).click();
  await expect(page.getByText('₹0 of ₹5,000 spent this month')).toBeVisible();
  await examine(guest, new URL(page.url()).pathname);
  await expect(guest.getByText('₹0 of ₹5,000 spent this month')).toBeVisible();

  await page.getByRole('button', { name: 'Change role of Gita Guest' }).click();
  await page.getByRole('combobox', { name: 'Role' }).selectOption('viewer');
  await page.getByRole('button', { name: 'Save role' }).click();
  await expect(page.getByText(/^Viewer, since/)).toBeVisible();
  await page.getByRole('button', { name: 'Remove Gita Guest' }).click();
  await page.getByRole('button', { name: 'Remove member' }).click();
  await expect(page.getByRole('button', { name: 'Remove Gita Guest' })).toHaveCount(0);
});

test('an administrator examines an organisation', async ({ browser, page }) => {
  test.setTimeout(200_000);
  const boss = await (await browser.newContext()).newPage();
  const bossPerson = newPerson('Ava Admin');
  await Promise.all([join(page, newPerson('Omar Owner')), join(boss, bossPerson)]);
  await grantRole(boss, 'country_superadmin');
  await setUpAuthenticator(boss, bossPerson);

  await open(page, '/organisations/new');
  await page.getByLabel('Legal name').fill('Check Works');
  await page.getByRole('button', { name: 'Add organisation' }).click();
  await page.getByRole('button', { name: 'Ask for a check' }).click();
  await page.getByLabel('Registration number').fill('U12345');
  await page.getByLabel('Tax number').fill('27AAACA1234A1Z5');
  await page.getByRole('button', { name: 'Send request' }).click();
  await expect(page.getByText('Check in progress')).toBeVisible();

  await examine(boss, '/admin/organisations');
  await boss.getByRole('button', { name: 'Decide the check of Check Works' }).click();
  await boss.getByLabel('Decision').selectOption('accept');
  await boss.getByLabel('Reason').fill('The register shows this company.');
  await boss.getByRole('button', { name: 'Save decision' }).click();
  await expect(boss.getByText('No organisations in this list')).toBeVisible();
  await open(page, new URL(page.url()).pathname);
  await expect(page.getByText('Verified', { exact: true })).toBeVisible();
});
