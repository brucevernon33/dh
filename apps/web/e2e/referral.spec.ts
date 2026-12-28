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

test('a referral goes from the need to a confirmed success', async ({ browser, page: author }) => {
  test.setTimeout(120_000);
  const referrer = await (await browser.newContext()).newPage();
  const visitor = await (await browser.newContext()).newPage();
  await Promise.all([
    join(author, newPerson('Priya Nair')),
    join(referrer, newPerson('Marco Bianchi')),
  ]);
  // Text with many digits looks like a phone number, and the API refuses it.
  const title = 'A finance system for three offices';

  await open(author, '/needs/new');
  await author.getByLabel('Title').fill(title);
  await author.getByRole('button', { name: 'Save draft' }).click();
  await expect(author.getByText('Use 10 to 5000 characters.')).toBeVisible();
  await author.getByLabel('Description').fill('We look for a team that can install it.');
  await author.getByLabel('Category').fill('Software');
  await author.getByLabel('Fee after success (INR)').fill('60,000');
  await author.getByLabel('Success condition').fill('The contract is signed.');
  await author.getByRole('button', { name: 'Save draft' }).click();
  await expect(author.getByRole('heading', { name: title })).toBeVisible();
  await expect(author.getByText('₹60,000 after success')).toBeVisible();
  await author.getByRole('button', { name: 'Publish' }).click();
  await author.getByRole('button', { name: 'Publish need' }).click();
  await expect(author.getByText('Select this statement to continue.')).toBeVisible();
  await author.getByLabel('I will pay the reward').check();
  await author.getByRole('button', { name: 'Publish need' }).click();
  await expect(author.getByText('Published', { exact: true })).toBeVisible();

  const candidate = newPerson('Ravi Kumar');
  await open(referrer, '/needs?type=service&country=IN');
  await referrer.getByRole('link', { name: title }).click();
  await referrer.getByRole('link', { name: 'Refer a person' }).click();
  await expect(referrer.getByText('This referral uses your one free action.')).toBeVisible();
  await open(referrer, '/plan');
  await referrer.getByRole('button', { name: 'Buy plan' }).click();
  await referrer.getByRole('button', { name: 'Make the payment fail' }).click();
  await expect(referrer.getByText('The payment failed. You can try again.')).toBeVisible();
  await referrer.getByRole('button', { name: 'Pay', exact: true }).click();
  await expect(referrer.getByText('The payment is complete')).toBeVisible();
  await referrer.getByRole('link', { name: 'Continue' }).click();
  await expect(referrer.getByText('Active', { exact: true })).toBeVisible();
  await open(referrer, '/needs?type=service&country=IN');
  await referrer.getByRole('link', { name: title }).click();
  await referrer.getByRole('link', { name: 'Refer a person' }).click();
  await referrer.getByLabel('Name of the person').fill(candidate.name);
  await referrer.getByLabel('Email of the person').fill(candidate.email);
  await referrer.getByLabel('The person permits me').check();
  await referrer.getByRole('button', { name: 'Send referral' }).click();
  await expect(referrer.getByRole('heading', { name: candidate.name })).toBeVisible();
  await expect(referrer.getByText('Waiting for consent', { exact: true })).toBeVisible();

  // The referred person has no account.
  await open(visitor, await emailLink(candidate.email));
  await visitor.getByRole('button', { name: 'I agree', exact: true }).click();
  await expect(visitor.getByText('We sent a code to')).toBeVisible();
  await visitor.getByLabel('Code').fill(await emailCode(candidate.email));
  await visitor.getByRole('button', { name: 'Give consent' }).click();
  await expect(visitor.getByText('You gave your consent')).toBeVisible();

  await open(author, author.url());
  await expect(author.getByText(candidate.name)).toHaveCount(0);
  await author.getByRole('link', { name: 'A person from Marco Bianchi' }).click();
  await expect(author.getByText('Hidden').first()).toBeVisible();
  await author.getByRole('button', { name: 'Accept' }).click();
  await author.getByLabel('I accept the reward terms').check();
  await author.getByRole('button', { name: 'Accept and pay' }).click();
  await expect(author.getByText('₹60,000')).toBeVisible();
  await author.getByRole('button', { name: 'Pay', exact: true }).click();
  await expect(author.getByText('The payment is complete')).toBeVisible();
  await author.getByRole('link', { name: 'Continue' }).click();
  await expect(author.getByText(candidate.email)).toBeVisible();
  await author.getByRole('button', { name: 'Confirm success' }).click();
  await author.getByRole('dialog').getByRole('button', { name: 'Confirm success' }).click();
  await expect(author.getByText('Successful', { exact: true })).toBeVisible();
  const reviewPage = new URL(author.url()).pathname;
  await open(referrer, '/referrals');
  await expect(referrer.getByText('Successful', { exact: true })).toBeVisible();
  await referrer.getByRole('link', { name: candidate.name }).click();
  await expect(referrer.getByText('Contact data seen by the requester')).toBeVisible();
  await open(referrer, '/earnings');
  await expect(referrer.getByText('less ₹6,000 commission')).toBeVisible();
  await open(author, '/payments');
  await expect(author.getByRole('link', { name: title })).toBeVisible();
  await author.getByRole('link', { name: /^Invoice/ }).click();
  await expect(author.getByRole('heading', { name: /^Invoice IN-/ })).toBeVisible();
  await examine(author, new URL(author.url()).pathname);

  // Each party can write one review, and the subject can reply and appeal.
  await open(author, reviewPage);
  await author.getByRole('button', { name: 'Send review' }).click();
  await expect(author.getByText('Select the stars.')).toBeVisible();
  await author.getByLabel('Stars').selectOption('4');
  await author.getByLabel('Your review').fill('The person was a good choice.');
  await author.getByRole('button', { name: 'Send review' }).click();
  await expect(author.getByText('4 of 5 stars', { exact: true })).toBeVisible();
  await expect(author.getByRole('button', { name: 'Send review' })).toHaveCount(0);
  await open(referrer, reviewPage);
  await referrer.getByRole('button', { name: 'Reply to this review' }).click();
  await referrer.getByLabel('Reply', { exact: true }).fill('Thank you for the work.');
  await referrer.getByRole('button', { name: 'Send reply' }).click();
  await expect(referrer.getByText('Thank you for the work.')).toBeVisible();
  await referrer.getByRole('button', { name: 'Appeal against this review' }).click();
  await referrer.getByLabel('Reason').fill('It is about a different person.');
  await referrer.getByRole('button', { name: 'Send appeal' }).click();
  await expect(referrer.getByText('Appeal in examination')).toBeVisible();
  await open(author, reviewPage);
  await expect(author.getByText('Appeal in examination')).toHaveCount(0);
  // The worker calculates the score later. The link comes with the score.
  const profile = author.getByRole('link', { name: 'Marco Bianchi' });
  await expect(async () => {
    await open(author, reviewPage);
    await expect(profile).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 15_000 });
  await profile.click();
  await expect(author.getByRole('heading', { name: 'Marco Bianchi' })).toBeVisible();
  await expect(author.getByText('The person was a good choice.')).toBeVisible();
});

test('a person answers a shared link after sign-in, and removes consent', async ({
  browser,
  page: referrer,
}) => {
  test.setTimeout(90_000);
  const author = await (await browser.newContext()).newPage();
  const candidate = await (await browser.newContext()).newPage();
  await Promise.all([
    join(author, newPerson('Lena Vogt')),
    join(referrer, newPerson('Mei Tan')),
    join(candidate, newPerson('Jon Reyes')),
  ]);
  await buyPlan(referrer);
  const needId = await publishNeed(author, 'A need with a link');
  await open(referrer, `/needs/${needId}/refer`);
  await referrer.getByRole('button', { name: 'Show my link' }).click();
  const link = await referrer.getByLabel('Your link', { exact: true }).inputValue();

  await open(candidate, link);
  await expect(candidate.getByText('Mei Tan shared this need with you.')).toBeVisible();
  await candidate.getByLabel('The requester can see my name').check();
  await candidate.getByRole('button', { name: 'I am interested' }).click();
  await expect(candidate.getByText('Waiting for the requester')).toBeVisible();
  await candidate.getByRole('button', { name: 'Remove my consent' }).click();
  await candidate.getByRole('button', { name: 'Remove consent', exact: true }).click();
  await expect(candidate.getByText('Closed', { exact: true })).toBeVisible();
});
