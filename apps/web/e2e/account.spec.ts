import { expect, test } from '@playwright/test';
import { emailLink, examine, fillSignIn, join, newPerson, open, PASSWORD, signUp } from './helpers';

test('a new person signs up, confirms the email address and signs in', async ({ page }) => {
  const person = newPerson('Asha Rao');
  await signUp(page, person);

  await open(page, '/sign-in');
  await fillSignIn(page, person.email);
  await expect(page.getByText('Confirm your email address first')).toBeVisible();

  await open(page, await emailLink(person.email));
  await page.getByRole('link', { name: 'Sign in' }).last().click();
  await fillSignIn(page, person.email, 'a wrong password');
  await expect(page.getByText('The email address or password is not correct.')).toBeVisible();
  await fillSignIn(page, person.email);
  await page.waitForURL('**/home');

  await page.getByRole('button', { name: `Account of ${person.name}` }).click();
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
  await expect(page).not.toHaveURL(/home/);
  await open(page, '/home');
  await expect(page).toHaveURL(/\/sign-in\?next=%2Fhome/);
});

test('a visitor comes back to the page after sign-in', async ({ page }) => {
  const person = newPerson('Marco Bianchi');
  await join(page, person);
  await page.context().clearCookies();
  await open(page, '/organisations');
  await fillSignIn(page, person.email);
  await page.waitForURL('**/organisations');
});

test('a person sets a new password, and the old one stops', async ({ page }) => {
  const person = newPerson('Lena Vogt');
  await join(page, person);
  await page.context().clearCookies();
  await open(page, '/forgot-password');
  await page.getByLabel('Email', { exact: true }).fill(person.email);
  await page.locator('form').getByRole('button').last().click();
  await expect(async () => {
    expect(await emailLink(person.email)).toContain('/reset-password');
  }).toPass();
  await open(page, await emailLink(person.email));
  const next = 'a new and long password';
  for (const field of await page.locator('input[autocomplete="new-password"]').all()) {
    await field.fill(next);
  }
  await page.locator('form button[type="submit"]').click();
  await expect(page.locator('form input[autocomplete="new-password"]')).toHaveCount(0);

  await open(page, '/sign-in');
  await fillSignIn(page, person.email, PASSWORD);
  await expect(page.getByText('The email address or password is not correct.')).toBeVisible();
  await fillSignIn(page, person.email, next);
  await page.waitForURL('**/home');
});

test('a person selects a time zone', async ({ page }) => {
  await join(page, newPerson('Tom Time'));
  await open(page, '/security');
  await expect(page.getByText(/started .* GMT\+5:30/)).toBeVisible();
  await open(page, '/profile');
  await page.getByLabel('Time zone').selectOption('Asia/Tokyo');
  await page.getByRole('button', { name: 'Save time zone' }).click();
  await expect(page.getByText('Time zone saved').first()).toBeVisible();
  await open(page, '/security');
  await expect(page.getByText(/started .* GMT\+9/)).toBeVisible();
});

test('a person adds a photo and removes it', async ({ page }) => {
  await join(page, newPerson('Fay Photo'));
  await open(page, '/profile');
  const buffer = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64',
  );
  const field = page.getByLabel('Upload a photo');
  await field.setInputFiles({ name: 'a.txt', mimeType: 'text/plain', buffer });
  await expect(page.getByText('Use a PNG, JPEG or WebP image')).toBeVisible();
  await field.setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer });
  await expect(page.getByRole('button', { name: 'Remove photo' })).toBeVisible();
  const photos = page.locator('img[src^="/api/v1/images/"]');
  await expect(photos).toHaveCount(2);
  await expect
    .poll(() => photos.first().evaluate((image) => (image as HTMLImageElement).naturalWidth))
    .toBe(256);
  await examine(page, '/profile');
  await page.getByRole('button', { name: 'Remove photo' }).click();
  await expect(photos).toHaveCount(0);
});

test('a person makes an organisation', async ({ page }) => {
  await join(page, newPerson('Priya Nair'));
  await open(page, '/organisations/new');
  await page.locator('input[name="name"]').fill('Nair Trading');
  await page.locator('select[name="countryCode"]').selectOption('IN');
  await page.locator('form button[type="submit"]').click();
  await expect(page.getByRole('heading', { name: 'Nair Trading' })).toBeVisible();
  await open(page, '/organisations');
  await expect(page.getByRole('main').getByText('Nair Trading')).toBeVisible();
});

test('a person permits automatic renewal, and stops it', async ({ page }) => {
  await join(page, newPerson('Nila Das'));
  await open(page, '/plan');
  await expect(page.getByText('The plan does not renew automatically.')).toBeVisible();
  const consent = page.getByRole('checkbox', { name: /Renew my plan automatically each year/ });
  await expect(consent).not.toBeChecked();
  await consent.check();
  await page.getByRole('button', { name: 'Buy plan' }).click();
  await page.getByRole('button', { name: 'Pay', exact: true }).click();
  await expect(page.getByText('The payment is complete')).toBeVisible();
  await page.getByRole('link', { name: 'Continue' }).click();
  await expect(page.getByText('The plan renews automatically.')).toBeVisible();
  await expect(consent).toHaveCount(0);
  await examine(page, '/plan');

  await page.getByRole('button', { name: 'Stop automatic renewal' }).click();
  await page.getByRole('button', { name: 'Stop the renewal' }).click();
  await expect(page.getByText('The plan does not renew automatically.')).toBeVisible();
  await expect(page.getByText('Active', { exact: true })).toBeVisible();
});
