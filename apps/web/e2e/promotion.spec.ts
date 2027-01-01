import { expect, test } from '@playwright/test';
import {
  buyPlan,
  examine,
  grantRole,
  join,
  newPerson,
  open,
  publishNeed,
  settled,
  setUpAuthenticator,
} from './helpers';

test('a person bids for an hour, buys a free position, and an administrator removes it', async ({
  browser,
  page,
}) => {
  test.setTimeout(200_000);
  const boss = await (await browser.newContext()).newPage();
  const bossPerson = newPerson('Ada Admin');
  await Promise.all([join(page, newPerson('Priya Nair')), join(boss, bossPerson)]);
  await grantRole(boss, 'country_superadmin');
  await setUpAuthenticator(boss, bossPerson);

  await open(page, '/promotions');
  await expect(page.getByText('You have no positions')).toBeVisible();
  await page.getByRole('link', { name: 'Promote a need' }).click();
  await expect(page.getByText('You have no public need')).toBeVisible();
  const title = `A payroll system ${bossPerson.email.slice(4, 12)}`;
  const needId = await publishNeed(page, title);
  await open(page, '/promotions/new');
  await expect(page.getByText('A yearly plan is necessary')).toBeVisible();
  await buyPlan(page);
  // The newest need is the usual selection. Thus, this test needs a second one.
  await publishNeed(page, 'A different need');

  await open(boss, `/needs/${needId}`);
  await expect(boss.getByRole('link', { name: 'Refer a person' })).toBeVisible();
  await expect(boss.getByRole('link', { name: 'Promote this need' })).toHaveCount(0);
  await open(page, `/needs/${needId}`);
  await page.getByRole('link', { name: 'Promote this need' }).click();
  await page.waitForURL(`**/promotions/new?need=${needId}`);
  await settled(page);
  await expect(page.getByLabel('Need')).toHaveValue(needId);
  // The first hour of each group can close while the test operates. The second cannot.
  await page
    .getByRole('button', { name: /^Bid for/ })
    .nth(1)
    .click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel(/^Highest price/).fill('1');
  await dialog.getByRole('button', { name: 'Save bid' }).click();
  await expect(dialog.getByText('Bid ₹2.50 or more.')).toBeVisible();
  await dialog.getByLabel(/^Highest price/).fill('20');
  await dialog.getByRole('button', { name: 'Save bid' }).click();
  await expect(page.getByText('Your bid: ₹20')).toBeVisible();
  await examine(page, `/promotions/new?need=${needId}`);

  await page
    .getByRole('button', { name: /^Buy for/ })
    .nth(1)
    .click();
  await page.waitForURL('**/checkout/test/**');
  await expect(page.getByRole('heading', { name: 'Sponsored position' })).toBeVisible();
  await page.getByRole('button', { name: 'Pay', exact: true }).click();
  await page.getByRole('link', { name: 'Continue' }).click();
  await page.waitForURL('**/promotions');
  await expect(page.getByText('Paid', { exact: true })).toBeVisible();
  await examine(page, '/promotions');
  await page.getByRole('button', { name: 'Cancel bid' }).click();
  await page.getByRole('button', { name: 'Cancel this bid' }).click();
  await expect(page.getByRole('heading', { name: 'Open bids' })).toHaveCount(0);

  await open(boss, '/admin/promotions');
  await boss.getByRole('button', { name: `Remove the promotion of ${title}` }).click();
  await boss.getByLabel('Reason').fill('The information is false.');
  await boss.getByRole('button', { name: 'Remove promotion' }).click();
  await expect(boss.getByText('Removed', { exact: true })).toBeVisible();
  await boss.getByRole('button', { name: 'Open the positions of Pune' }).click();
  await boss.getByLabel('Reason').fill('The demand is high.');
  await boss.getByRole('button', { name: 'Open positions' }).click();
  await expect(boss.getByRole('button', { name: 'Close the positions of Pune' })).toBeVisible();
  await examine(boss, '/admin/promotions');

  await open(page, '/promotions');
  await expect(page.getByText('Removed', { exact: true })).toBeVisible();
});
