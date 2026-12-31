import { readFile } from 'node:fs/promises';
import { expect, type Page, test } from '@playwright/test';
import {
  apiOf,
  emailLink,
  examine,
  fillSignIn,
  grantRole,
  join,
  newPerson,
  open,
  PASSWORD,
  publishNeed,
  rest,
  setUpAuthenticator,
} from './helpers';

/** Writes the reason in the open dialog and sends the form. */
async function decide(page: Page, button: string, reason: string, option?: string) {
  const dialog = page.getByRole('dialog');
  if (option) await dialog.getByLabel('Decision').selectOption(option);
  await dialog.getByLabel('Reason').fill(reason);
  await dialog.getByRole('button', { name: button }).click();
  await expect(dialog).toHaveCount(0);
}

test('reports, appeals and privacy requests operate', async ({ browser, page }) => {
  test.setTimeout(240_000);
  const newPage = async () => (await browser.newContext()).newPage();
  const [author, reader, second] = [await newPage(), await newPage(), await newPage()];
  const people = {
    first: newPerson('Fay First'),
    second: newPerson('Sam Second'),
    reader: newPerson('Rory Reader'),
  };
  await join(author, newPerson('Ari Author'));
  const title = 'A need with a false statement';
  const needPath = `/needs/${await publishNeed(author, title)}`;
  await rest(author);
  await join(second, people.second);
  await grantRole(second, 'country_superadmin');
  await setUpAuthenticator(second, people.second);
  await rest(second);
  await join(page, people.first);
  await grantRole(page, 'country_superadmin');
  await setUpAuthenticator(page, people.first);
  await rest(page);
  await join(reader, people.reader);

  // A reader reports the need, and a moderator hides it.
  await open(reader, needPath);
  await reader.getByRole('button', { name: 'Report this need' }).click();
  await reader.getByRole('button', { name: 'Send report' }).click();
  await expect(reader.getByText('Select a reason.')).toBeVisible();
  await reader.getByRole('dialog').getByLabel('Reason').selectOption('false_information');
  await reader.getByLabel('Details (optional)').fill('This office does not exist.');
  await reader.getByRole('button', { name: 'Send report' }).click();
  await expect(reader.getByRole('dialog')).toHaveCount(0);

  await open(page, '/admin/reports');
  await expect(page.getByText('This office does not exist.')).toBeVisible();
  await page.getByRole('button', { name: `Hide ${title}` }).click();
  await decide(page, 'Hide item', 'The office does not exist.');
  await expect(page.getByText('This office does not exist.')).toHaveCount(0);
  await reader.goto(needPath);
  await expect(reader.getByRole('heading', { name: 'This page does not exist' })).toBeVisible();
  await expect(reader.getByText(title)).toHaveCount(0);
  await rest(reader);

  // The author appeals, and only a different administrator can decide.
  await open(author, needPath);
  await author.getByRole('link', { name: 'Read the reason or appeal' }).click();
  await expect(author.getByText('Reason: The office does not exist.')).toBeVisible();
  await author.getByRole('button', { name: `Appeal against the removal of ${title}` }).click();
  await decide(author, 'Send appeal', 'The office opened this week.');
  await expect(author.getByText('An administrator examines your appeal.')).toBeVisible();
  await author.context().close();
  await open(page, '/admin/appeals');
  await expect(page.getByText('You removed this item.')).toBeVisible();
  await rest(page);
  await open(second, '/admin/appeals');
  await second.getByRole('button', { name: `Decide the appeal about ${title}` }).click();
  await decide(second, 'Save decision', 'The office is open.', 'accept');
  await rest(second);
  await open(reader, needPath);
  await expect(reader.getByRole('heading', { name: title })).toBeVisible();

  // A person downloads their data, then asks for the deletion of the account.
  await open(reader, '/my-data');
  const downloading = reader.waitForEvent('download');
  await reader.getByRole('button', { name: 'Download file' }).click();
  const file = await readFile(await (await downloading).path(), 'utf8');
  expect(JSON.parse(file).user.email).toBe(people.reader.email);
  await reader.getByRole('button', { name: 'Delete account' }).click();
  await reader.getByLabel('I know that I cannot get my account back.').check();
  await reader.getByRole('button', { name: 'Ask for deletion' }).click();
  await expect(reader.getByText('An administrator examines your request.')).toBeVisible();
  await open(page, '/admin/privacy');
  await page.getByRole('button', { name: `Decide the request of ${people.reader.name}` }).click();
  await decide(page, 'Save decision', 'The person asked for it.', 'accept');
  await open(reader, '/home');
  await expect(reader).toHaveURL(/sign-in/);
  await reader.context().close();
  await open(page, '/admin/removals?kind=deleted');
  await expect(page.getByText('Waits for a second superadmin')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Approve erasure' })).toHaveCount(0);
  await rest(page);
  await examine(second, '/admin/removals?kind=deleted');
  await second.getByRole('button', { name: 'Approve erasure' }).click();
  await second.getByLabel('I examined the item.').check();
  await second.getByRole('dialog').getByRole('button', { name: 'Approve erasure' }).click();
  await expect(second.getByText('Privacy request. Approved.')).toBeVisible();

  // A person cannot approve the erasure that they asked for.
  await open(second, needPath);
  await second.getByRole('button', { name: 'Delete this need' }).click();
  await decide(second, 'Delete item', 'The author asked for it.');
  await open(second, '/admin/removals?kind=deleted');
  await second.getByRole('button', { name: `Ask for erasure of ${title}` }).click();
  await decide(second, 'Ask for erasure', 'The text is illegal.');
  await expect(second.getByText('Waits for a second superadmin')).toBeVisible();
  await expect(second.getByRole('button', { name: 'Approve erasure' })).toHaveCount(0);
});

test('a sign-up through a VPN waits for a manual check', async ({ browser, page }) => {
  test.setTimeout(120_000);
  const admin = newPerson('Ana Admin');
  await join(page, admin);
  await grantRole(page, 'country_superadmin');
  await setUpAuthenticator(page, admin);
  const context = { extraHTTPHeaders: { 'x-forwarded-for': '203.0.113.9' } };
  const hidden = await (await browser.newContext(context)).newPage();
  const vera = newPerson('Vera Vpn');
  await open(hidden, '/sign-up');
  await hidden.getByLabel('Name', { exact: true }).fill(vera.name);
  await hidden.getByLabel('Email', { exact: true }).fill(vera.email);
  await hidden.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await hidden.getByLabel('Country').selectOption('IN');
  await hidden.getByLabel('I am 18 years old or more.').check();
  await hidden.getByRole('button', { name: 'Create account' }).click();
  await expect(hidden.getByText('You cannot sign up through a VPN')).toBeVisible();
  await hidden.getByLabel('Ask for a manual check.').check();
  await hidden.getByRole('button', { name: 'Create account' }).click();
  await expect(hidden.getByText('Check your email')).toBeVisible();
  await open(hidden, await emailLink(vera.email));
  await open(hidden, '/sign-in');
  await fillSignIn(hidden, vera.email);
  await expect(hidden.getByText('An administrator must examine this account first.')).toBeVisible();
  await open(page, '/admin/sign-ups');
  await expect(page.getByText('VPN, proxy or Tor')).toBeVisible();
  await page.getByRole('button', { name: `Decide the sign-up of ${vera.name}` }).click();
  await decide(page, 'Save decision', 'The person sent a document.', 'accept');
  await fillSignIn(hidden, vera.email);
  await hidden.waitForURL('**/home');

  await page.getByRole('button', { name: 'Add exception for a network' }).click();
  await page.getByLabel('IP address').fill('192.0.2.50');
  await decide(page, 'Add exception', 'The office in Pune');
  await expect(page.getByText('a maximum of 50 accounts')).toBeVisible();
  await page.getByRole('button', { name: 'Remove the exception: The office in Pune' }).click();
  await expect(page.getByText('No exceptions')).toBeVisible();
  await open(page, '/admin/rewards');
  await expect(page.getByRole('heading', { name: 'Rewards on hold', exact: true })).toBeVisible();
  expect((await (await apiOf(page)).admin.rewards.held()).data).toEqual(expect.any(Array));
});

test('the pages of the administrators obey the quality rules', async ({ page }) => {
  test.setTimeout(120_000);
  const person = newPerson('Quinn Quality');
  await join(page, person);
  await grantRole(page, 'country_superadmin');
  await setUpAuthenticator(page, person);
  for (const path of ['reports', 'removals', 'appeals', 'sign-ups', 'privacy', 'rewards']) {
    await examine(page, `/admin/${path}`);
  }
});
