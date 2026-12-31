import { expect, test } from '@playwright/test';
import {
  apiOf,
  buyPlan,
  examine,
  grantRole,
  join,
  needInput,
  newPerson,
  open,
  setUpAuthenticator,
} from './helpers';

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

test('a finance member sees the payments of the organisation, and a viewer does not', async ({
  browser,
  page,
}) => {
  test.setTimeout(120_000);
  const member = await (await browser.newContext()).newPage();
  const memberPerson = newPerson('Fina Finance');
  await Promise.all([join(page, newPerson('Olaf Owner')), join(member, memberPerson)]);
  const [owner, guest] = [await apiOf(page), await apiOf(member)];
  const { data: organisation } = await owner.organisations.create({
    name: 'Paying Works',
    countryCode: 'IN',
  });
  const path = `/organisations/${organisation.id}`;
  await owner.organisations.invite(organisation.id, { email: memberPerson.email, role: 'viewer' });
  const [invitation] = (await guest.organisations.myInvitations()).data;
  await guest.organisations.answerInvitation(invitation?.id as string, true);

  await examine(page, `${path}/payments`);
  await expect(page.getByText('The organisation has no payments')).toBeVisible();

  // The owner promotes a need of the organisation.
  await buyPlan(page);
  const need = await owner.needs.create({
    ...needInput('A payroll system for Paying Works'),
    organisationId: organisation.id,
  });
  await owner.needs.submit(need.data.id);
  await owner.needs.approve(need.data.id);
  const { data: periods } = await owner.promotions.periods({ country: 'IN' });
  // The first hour can close while the test operates.
  const startsAt = periods.items.filter(({ state }) => state === 'buy')[1]?.startsAt as string;
  const { data: checkout } = await owner.promotions.buy({ needId: need.data.id, startsAt });
  await owner.testCheckout.complete(checkout.paymentId, 'paid');

  await open(member, path);
  await expect(member.getByRole('link', { name: 'See the payments' })).toHaveCount(0);
  await member.goto(`${path}/payments`);
  await expect(member.getByRole('heading', { name: 'This page does not exist' })).toBeVisible();
  await expect(member.getByText('Paid by')).toHaveCount(0);

  const { data: members } = await owner.organisations.members(organisation.id);
  const viewer = members.find(({ role }) => role === 'viewer');
  await owner.organisations.changeRole(organisation.id, viewer?.id as string, 'finance');
  await open(member, path);
  await member.getByRole('link', { name: 'See the payments' }).click();
  await expect(member.getByText(/^Paid by Olaf Owner/)).toBeVisible();
  await examine(member, `${path}/payments`);
  await member.getByRole('link', { name: /^Invoice/ }).click();
  await expect(member.getByRole('heading', { name: /^Invoice IN-/ })).toBeVisible();
  await expect(member.getByText('Paid by Olaf Owner')).toBeVisible();
  await examine(member, new URL(member.url()).pathname);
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

test('a second click during a slow page load does not add a second organisation', async ({
  page,
}) => {
  await join(page, newPerson('Sara Slow'));
  await open(page, '/organisations/new');
  let added = 0;
  page.on('response', (response) => {
    const isAdd =
      response.request().method() === 'POST' && response.url().endsWith('/organisations');
    if (isAdd && response.ok()) added += 1;
  });
  // The API is fast. Only the next page is slow.
  await page.route(
    (url) => url.searchParams.has('_rsc'),
    async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      await route.continue();
    },
  );
  await page.getByLabel('Legal name').fill('Slow Works');
  await page.getByRole('button', { name: 'Add organisation' }).click();
  await expect.poll(() => added).toBe(1);
  // The name of the button changes. A press of Enter in the field does the same as a click.
  await page.getByLabel('Legal name').press('Enter');
  await expect(page.getByRole('button', { name: 'Adding…' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Slow Works' })).toBeVisible();
  expect(added).toBe(1);
});
