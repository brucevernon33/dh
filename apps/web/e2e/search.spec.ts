import { expect, test } from '@playwright/test';
import {
  apiOf,
  buyPlan,
  emailLink,
  join,
  needInput,
  newPerson,
  open,
  publishNeed,
  settled,
} from './helpers';

test('a person searches near a city, saves the search and gets an email', async ({
  browser,
  page: author,
}) => {
  test.setTimeout(90_000);
  const reader = await (await browser.newContext()).newPage();
  const person = newPerson('Rosa Reader');
  await Promise.all([join(author, newPerson('Omar Owner')), join(reader, person)]);
  const word = `harvest${Math.random()
    .toString(36)
    .replace(/[^a-z]/g, '')}`;

  await open(author, '/needs/new');
  await author.getByLabel('Title').fill(`A ${word} machine`);
  await author.getByLabel('Description').fill('We look for a machine for two farms.');
  await author.getByLabel('Category').fill('Farms');
  await author.getByLabel('City').selectOption('Mumbai, Maharashtra');
  await author.getByLabel('Locality').fill('Bandra');
  await author.getByLabel('Fee after success (INR)').fill('5,000');
  await author.getByLabel('Success condition').fill('The machine is sold.');
  await author.getByRole('button', { name: 'Save draft' }).click();
  await expect(author.getByText('Bandra, Mumbai, Maharashtra, India')).toBeVisible();
  const needId = new URL(author.url()).pathname.split('/').at(-1) as string;
  await (await apiOf(author)).needs.submit(needId);

  await open(reader, '/needs');
  await reader.getByLabel('Words').fill(word);
  await reader.getByLabel('City').selectOption('Pune');
  await reader.getByRole('button', { name: 'Search', exact: true }).click();
  await expect(
    reader.getByRole('heading', { name: 'No need agrees with the filter' }),
  ).toBeVisible();
  await settled(reader);
  await reader.getByLabel('Distance').selectOption('250');
  await reader.getByRole('button', { name: 'Search', exact: true }).click();
  await reader.getByRole('link', { name: `A ${word} machine` }).click();
  await expect(reader.getByText('New, No reviews')).toBeVisible();

  await open(reader, `/needs?words=${word}`);
  await reader.getByRole('button', { name: 'Save this search' }).click();
  await reader.getByLabel('Name of the search').fill('Machines');
  await reader.getByRole('button', { name: 'Save search', exact: true }).click();
  await expect(reader.getByText('Search saved', { exact: true })).toBeVisible();
  // A second open need of one person needs a plan.
  await buyPlan(author);
  const secondId = await publishNeed(author, `A second ${word} machine`);
  await expect(async () => {
    expect(await emailLink(person.email)).toContain(`/needs/${secondId}`);
  }).toPass({ timeout: 20_000 });

  await open(reader, '/searches');
  await reader.getByRole('button', { name: 'Stop emails for Machines' }).click();
  await expect(reader.getByText('Emails off')).toBeVisible();
  await reader.getByRole('button', { name: 'Remove Machines' }).click();
  await expect(reader.getByText('You have no saved searches')).toBeVisible();

  // The author sees a warning before a second post for the same need.
  const copy = await (await apiOf(author)).needs.create(needInput(`A second ${word} machine`));
  await open(author, `/needs/${copy.data.id}`);
  await expect(author.getByText('Some public needs are almost the same')).toBeVisible();
  await expect(author.getByRole('link', { name: `A second ${word} machine` })).toBeVisible();
});
