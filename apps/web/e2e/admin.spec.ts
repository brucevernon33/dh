import { createApiClient } from '@dh/api/client';
import { expect, test } from '@playwright/test';
import {
  apiOf,
  bootstrapAdmin,
  buyPlan,
  emailCode,
  emailLink,
  examine,
  fillSignIn,
  grantRole,
  join,
  newPerson,
  open,
  publishNeed,
  setUpAuthenticator,
} from './helpers';
import { AI_URL, APP_URL } from './settings';

test('the first superadmin needs a strong sign-in, and can suspend a user', async ({
  browser,
  page,
}) => {
  test.setTimeout(240_000);
  const admin = newPerson('Ada Admin');
  const target = newPerson('Oscar Target');
  const other = await (await browser.newContext()).newPage();
  await join(other, target);

  await join(page, admin);
  await open(page, '/admin');
  await expect(
    page.getByRole('heading', { name: 'This area is for administrators' }),
  ).toBeVisible();

  expect(bootstrapAdmin(admin.email)).toContain('is now the global superadmin');
  expect(() => bootstrapAdmin(target.email)).toThrow(/already exists/);
  await open(page, '/admin');
  await expect(
    page.getByRole('heading', { name: 'Admin pages need a stronger sign-in' }),
  ).toBeVisible();

  await setUpAuthenticator(page, admin);
  await open(page, `/admin/users?query=${encodeURIComponent(target.email)}`);
  await page.getByRole('button', { name: `Warn ${target.name}` }).click();
  await page.getByLabel('The violation is serious').check();
  await page.getByLabel('Reason').fill('The posts are not true');
  await page.getByRole('button', { name: 'Send warning' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button', { name: `Credits of ${target.name}` }).click();
  await page.getByLabel('Number of credits').fill('2');
  await page.getByLabel('Reason').fill('A gift for a new user');
  await page.getByRole('button', { name: 'Change credits' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await open(other, '/moderation');
  await expect(other.getByText('You also lost the free action.')).toBeVisible();
  await examine(other, '/plan');
  await expect(other.getByText('You have 2 credits.')).toBeVisible();
  await page.getByRole('button', { name: `Suspend ${target.name}` }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Suspend user' }).click();
  await expect(dialog.getByText('Write a reason with 5 characters or more.')).toBeVisible();
  await dialog.getByLabel('Reason').fill('Repeated spam');
  await dialog.getByRole('button', { name: 'Suspend user' }).click();
  await expect(page.getByRole('button', { name: `Restore ${target.name}` })).toBeVisible();

  // The session of the user ends immediately, and a new sign-in is not possible.
  await open(other, '/home');
  await expect(other).toHaveURL(/sign-in/);
  await fillSignIn(other, target.email);
  await expect(other.getByText('This account is suspended.')).toBeVisible();

  await open(page, '/admin/audit');
  await expect(page.getByText('Repeated spam')).toBeVisible();
  for (const path of [
    '/admin',
    '/admin/roles',
    '/admin/country-checks',
    '/admin/country-shares',
    '/admin/countries',
  ]) {
    await open(page, path);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.getByText('Something went wrong')).toHaveCount(0);
  }
  await expect(page.getByText('India')).toBeVisible();

  // A referrer opens a dispute, and the administrator decides it.
  const [author, referrer] = [
    await (await browser.newContext()).newPage(),
    await (await browser.newContext()).newPage(),
  ];
  await Promise.all([
    join(author, newPerson('Bela Buyer')),
    join(referrer, newPerson('Remy Referrer')),
  ]);
  await buyPlan(referrer);
  const needId = await publishNeed(author, 'A disputed need');
  const candidate = newPerson('Cara Candidate');
  const sent = await (await apiOf(referrer)).needs.refer(needId, {
    ...candidate,
    permissionConfirmed: true,
  });
  const token = (await emailLink(candidate.email)).split('/').at(-1) as string;
  const visitor = createApiClient({ baseUrl: APP_URL, headers: { origin: APP_URL } });
  await visitor.consent.requestCode(token);
  const code = await emailCode(candidate.email);
  await visitor.consent.decide(token, { code, decision: 'give' });
  await (await apiOf(author)).referrals.reject(sent.data.id, 'It does not fit.');
  await open(referrer, `/referrals/${sent.data.id}`);
  await expect(referrer.getByText('It does not fit.')).toBeVisible();
  await referrer.getByRole('button', { name: 'Open a dispute' }).click();
  await referrer.getByLabel('Reason').fill('They signed the contract.');
  await referrer.getByRole('button', { name: 'Open dispute' }).click();
  await expect(referrer.getByText('The referrer opened a dispute')).toBeVisible();

  await open(page, '/admin/disputes');
  await expect(page.getByText('They signed the contract.')).toBeVisible();
  await page.getByRole('button', { name: 'Decide the dispute about A disputed need' }).click();
  await page.getByLabel('Decision').selectOption('referrer');
  await page.getByLabel('Reason').fill('The contract shows it.');
  await page.getByRole('button', { name: 'Save decision' }).click();
  await expect(page.getByText('No open disputes')).toBeVisible();
  await open(page, '/admin/disputes?status=resolved');
  await expect(page.getByText('For the referrer')).toBeVisible();
  await open(referrer, referrer.url());
  await expect(referrer.getByText('Successful', { exact: true })).toBeVisible();
  await open(page, '/admin/audit');
  await expect(page.getByText('A referred person').first()).toBeVisible();

  await open(page, '/admin/payments');
  await page.getByRole('button', { name: 'Refund the payment of Remy Referrer' }).click();
  await page.getByLabel('Reason').fill('The person paid by mistake.');
  await page.getByRole('button', { name: 'Refund payment' }).click();
  await expect(page.getByText('Refunded', { exact: true }).first()).toBeVisible();
  await open(referrer, '/plan');
  await expect(referrer.getByText('No plan', { exact: true })).toBeVisible();

  await open(page, '/admin/prices');
  await page.getByRole('button', { name: 'Propose a price' }).click();
  await page.getByLabel('Price for one year, without tax').fill('12');
  // The new price starts later. Thus, the other tests keep the present price.
  const start = new Date(Date.now() + 300 * 86_400_000).toISOString().slice(0, 10);
  await page.getByLabel('Start date').fill(start);
  await page.getByLabel('Reason').fill('A higher price');
  await page.getByRole('button', { name: 'Save proposal' }).click();
  await expect(page.getByText('Write the tax and the commission as numbers')).toBeVisible();
  await page.getByLabel('Tax in %').fill('18');
  await page.getByLabel('Commission in %').fill('7.5');
  await page.getByRole('button', { name: 'Save proposal' }).click();
  await expect(page.getByText('Waits for approval')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Approve' })).toHaveCount(0);
  const second = await (await browser.newContext()).newPage();
  const secondPerson = newPerson('Sia Second');
  await join(second, secondPerson);
  await grantRole(second, 'country_superadmin');
  await setUpAuthenticator(second, secondPerson);
  await open(second, '/admin/prices');
  await second.getByRole('button', { name: /^Approve India/ }).click();
  await second.getByRole('button', { name: 'Approve price' }).click();
  await expect(second.getByText('Waits for approval')).toHaveCount(0);
  await second.context().close();
  await open(page, '/admin/prices');
  await page.getByRole('button', { name: 'Price levels of India' }).click();
  await page.getByRole('textbox', { name: 'Levels' }).fill('1000: 20\n10000: 30');
  await page.getByLabel('Reason').fill('The first levels');
  await page.getByRole('button', { name: 'Save levels' }).click();
  await expect(page.getByText('The levels are saved').first()).toBeVisible();
  await page.getByRole('button', { name: 'Settings of India' }).click();
  await page
    .getByRole('textbox', { name: 'Refund rules' })
    .fill('We give the money back in the first 14 days.');
  await page.getByLabel('Reason').fill('The first refund rules');
  await page.getByRole('button', { name: 'Save settings' }).click();
  await expect(page.getByText('The settings are saved').first()).toBeVisible();
  await open(author, '/plan');
  await expect(author.getByText('We give the money back in the first 14 days.')).toBeVisible();

  await open(page, '/admin/country-shares');
  await page.getByRole('button', { name: 'Set a share' }).click();
  await page.getByLabel('Country of the requester').selectOption('IN');
  await page.getByLabel('Country of the referrer').selectOption('US');
  await page.getByLabel('Share of the requester country (%)').fill('70');
  await page.getByLabel('Reason').fill('The written contract');
  await page.getByRole('button', { name: 'Save share' }).click();
  await expect(page.getByRole('cell', { name: '70%' })).toBeVisible();

  // A stopped country does not accept new accounts.
  await open(page, '/admin/countries');
  for (const [status, isOpen] of [
    ['stopped', false],
    ['active', true],
  ] as const) {
    await page.getByRole('button', { name: 'Change status of United States' }).click();
    await page.getByLabel('New status').selectOption(status);
    await page.getByLabel('Reason').fill('A test of the status');
    await page.getByRole('dialog').getByRole('button', { name: 'Change status' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await open(other, '/sign-up');
    await expect(other.getByRole('option', { name: 'United States' })).toHaveCount(isOpen ? 1 : 0);
  }
  await open(page, '/admin/payouts');
  await expect(page.getByRole('heading', { name: 'Payouts', exact: true })).toBeVisible();

  // The assistant writes a proposal and changes a question into filters.
  await page.getByRole('link', { name: 'Assistant' }).click();
  await page.getByLabel('Model').fill('a-model');
  await page.getByLabel('Address').fill(AI_URL);
  await page.getByRole('button', { name: 'Save setting' }).click();
  await expect(page.getByText('Ada Admin changed the setting.')).toBeVisible();
  await open(author, '/needs/new');
  await author.getByLabel('Tell us in your own words').fill('My hotel needs a gardener.');
  await author.getByRole('button', { name: 'Write a proposal' }).click();
  await expect(author.getByLabel('Title')).toHaveValue('A gardener for a hotel');
  await open(author, '/needs');
  await author.getByLabel('Ask a question').fill('Who needs a gardener near Pune?');
  await author.getByRole('button', { name: 'Ask', exact: true }).click();
  await expect(author.getByText('“gardener”, Service, 50 km from Pune, India')).toBeVisible();
  await expect(author.getByLabel('Distance')).toHaveValue('50');
});
