import { expect, test } from '@playwright/test';
import {
  buyPlan,
  emailCode,
  emailLink,
  examine,
  join,
  newPerson,
  open,
  publishNeed,
} from './helpers';

test('an opportunity waits for consent and becomes a referral', async ({ browser, page }) => {
  test.setTimeout(150_000);
  const requester = await (await browser.newContext()).newPage();
  const visitor = await (await browser.newContext()).newPage();
  const candidate = newPerson('Ravi Kumar');
  await Promise.all([
    join(page, newPerson('Marco Bianchi')),
    join(requester, newPerson('Priya Nair')),
  ]);
  await buyPlan(page);
  await buyPlan(requester);
  const need = 'A finance lead for our office';
  const needPath = `/needs/${await publishNeed(requester, need)}`;

  const title = `A finance lead from ${candidate.email.slice(4, 8).replace(/\d/g, 'x')}`;
  await open(page, '/opportunities/new');
  await page.getByLabel('Title').fill(title);
  await page.getByLabel('Description').fill('Nine years of work in a large company.');
  await page.getByLabel('Category').fill('Finance');
  await page
    .getByLabel('Last day')
    .fill(new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10));
  await page.getByLabel('Name of the person').fill(candidate.name);
  await page.getByLabel('Email of the person').fill(candidate.email);
  await page.getByRole('button', { name: 'Send opportunity' }).click();
  await expect(page.getByText('Ask the person first')).toBeVisible();
  await page.getByLabel('The person permits me').check();
  await page.getByRole('button', { name: 'Send opportunity' }).click();
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
  await expect(page.getByText('We asked the person for consent')).toBeVisible();
  const path = new URL(page.url()).pathname;
  await open(requester, '/opportunities');
  await expect(requester.getByText(title)).toHaveCount(0);

  const link = await emailLink(candidate.email);
  await open(visitor, link);
  await examine(visitor, new URL(link).pathname);
  await visitor.getByRole('button', { name: 'I agree', exact: true }).click();
  await expect(visitor.getByText('We sent a code to')).toBeVisible();
  await visitor.getByLabel('Code').fill(await emailCode(candidate.email));
  await visitor.getByRole('button', { name: 'Give consent' }).click();
  await expect(visitor.getByText('You gave your consent')).toBeVisible();

  await open(requester, '/opportunities');
  await expect(requester.getByRole('link', { name: title })).toBeVisible();
  // The page of the need shows it too, but only to the requester.
  await open(page, needPath);
  await expect(page.getByRole('heading', { name: 'Related opportunities' })).toHaveCount(0);
  await open(requester, needPath);
  await expect(requester.getByRole('heading', { name: 'Related opportunities' })).toBeVisible();
  await examine(requester, needPath);
  await requester.getByRole('link', { name: title }).click();
  await requester.getByLabel('Your need').selectOption({ label: need });
  await requester.getByRole('button', { name: 'Send request' }).click();
  await expect(requester.getByText('Waiting', { exact: true })).toBeVisible();
  await expect(requester.getByText(candidate.name)).toHaveCount(0);
  await examine(requester, path);

  await open(page, path);
  await page.getByRole('button', { name: 'Accept' }).click();
  await page.getByLabel('The person permits me').check();
  await page.getByRole('button', { name: 'Send referral' }).click();
  await expect(page.getByText('Accepted', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Open the referral' }).click();
  await expect(page.getByRole('heading', { name: candidate.name })).toBeVisible();
  for (const address of ['/opportunities', '/opportunities/mine', '/opportunities/new', path]) {
    await examine(page, address);
  }
});
