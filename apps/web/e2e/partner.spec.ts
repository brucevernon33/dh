import { createHash, randomBytes } from 'node:crypto';
import { expect, test } from '@playwright/test';
import {
  examine,
  fillSignIn,
  grantRole,
  join,
  newPerson,
  open,
  setUpAuthenticator,
} from './helpers';
import { APP_URL } from './settings';

const BACK = 'http://localhost:4299/back';
const REST = `${APP_URL}/api/partner/v1`;

test('a partner connects an application, and the person removes it', async ({ browser, page }) => {
  test.setTimeout(200_000);
  const boss = await (await browser.newContext()).newPage();
  const bossPerson = newPerson('Ada Admin');
  await Promise.all([join(page, newPerson('Otto Owner')), join(boss, bossPerson)]);
  await grantRole(boss, 'country_superadmin');
  await setUpAuthenticator(boss, bossPerson);

  await open(page, '/partner');
  await page.getByRole('link', { name: 'Ask for access' }).click();
  await page.getByLabel('Name of the product').fill('Jobs Desk');
  await page.getByLabel('Website').fill('jobs.example.com');
  await page.getByRole('button', { name: 'Send request' }).click();
  await expect(page.getByText('Enter an address that starts with https://.')).toBeVisible();
  await page.getByLabel('Website').fill('https://jobs.example.com');
  await page.getByLabel('Access').selectOption('live');
  await page.getByRole('button', { name: 'Send request' }).click();
  await expect(page.getByText('An administrator examines your request')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add application' })).toHaveCount(0);
  const partnerPath = new URL(page.url()).pathname;

  await open(boss, '/admin/partners?status=waiting');
  await boss.getByRole('button', { name: 'Approve Jobs Desk' }).click();
  await boss.getByLabel('Reason').fill('We examined the company.');
  await boss.getByRole('button', { name: 'Approve partner' }).click();
  await expect(boss.getByText('No partners')).toBeVisible();

  await open(page, partnerPath);
  await page.getByRole('button', { name: 'Add application' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Name', { exact: true }).fill('Jobs agent');
  await dialog.getByLabel('Type').selectOption('device');
  await dialog.getByLabel('Return addresses').fill(BACK);
  await dialog.getByRole('button', { name: 'Add application' }).click();
  await expect(dialog.getByText('Select one right or more.')).toBeVisible();
  await dialog.getByLabel('Search and read needs').check();
  await dialog.getByRole('button', { name: 'Add application' }).click();
  await expect(dialog.getByText('Copy these values now.')).toBeVisible();
  const clientId = await dialog.locator('code').innerText();
  await dialog.getByRole('button', { name: 'I copied the values' }).click();
  await expect(page.getByText('Waits for approval')).toBeVisible();

  await open(boss, '/admin/partners');
  await boss.getByRole('button', { name: 'Approve application' }).click();
  await boss.getByRole('button', { name: 'Approve', exact: true }).click();
  await expect(boss.getByRole('button', { name: 'Approve application' })).toHaveCount(0);
  await examine(boss, '/admin/partners');

  await open(page, partnerPath);
  await page.getByRole('button', { name: 'Add webhook' }).click();
  await dialog.getByLabel('Address').fill('https://hooks.example.com/dh');
  await dialog.getByRole('button', { name: 'Add webhook' }).click();
  await expect(dialog.locator('code')).toContainText('whsec_');
  await dialog.getByRole('button', { name: 'I copied the values' }).click();
  await page.getByRole('button', { name: 'Stop https://hooks.example.com/dh' }).click();
  await page.getByRole('button', { name: 'Stop webhook' }).click();
  await expect(page.getByText('Stopped', { exact: true })).toBeVisible();

  // Test access has its own people.
  await open(page, '/partner/new');
  await page.getByLabel('Name of the product').fill('Trial Desk');
  await page.getByLabel('Website').fill('https://trial.example.com');
  await page.getByRole('button', { name: 'Send request' }).click();
  await expect(page.getByRole('heading', { name: 'Trial Desk' })).toBeVisible();
  const trialPath = new URL(page.url()).pathname;
  await open(boss, '/admin/partners?status=waiting');
  await boss.getByRole('button', { name: 'Approve Trial Desk' }).click();
  await boss.getByLabel('Reason').fill('We examined the company.');
  await boss.getByRole('button', { name: 'Approve partner' }).click();
  await expect(boss.getByRole('dialog')).toHaveCount(0);
  await open(page, trialPath);
  await page.getByRole('button', { name: 'Add test person' }).click();
  await dialog.getByRole('button', { name: 'Add test person' }).click();
  await expect(dialog.locator('code').first()).toContainText('@');
  const [email = '', password = ''] = await dialog.locator('code').allInnerTexts();
  await dialog.getByRole('button', { name: 'I copied the values' }).click();
  const trial = await (await browser.newContext()).newPage();
  await open(trial, '/sign-in');
  await fillSignIn(trial, email, password);
  await trial.waitForURL('**/home');
  await trial.context().close();

  // The partner reports a payment that the platform does not have.
  await open(page, partnerPath);
  await page.getByLabel('Month').fill(new Date().toISOString().slice(0, 7));
  await page.getByLabel('Payments', { exact: true }).fill('INV-104: 5.90');
  await page.getByRole('button', { name: 'Send report' }).click();
  await expect(page.getByText('1 payment, ₹5.90')).toBeVisible();
  await open(boss, '/admin/partners');
  await boss.getByRole('link', { name: 'Payments of Jobs Desk' }).click();
  await expect(boss.getByText('1 differences')).toBeVisible();
  await expect(boss.getByText('INV-104')).toBeVisible();
  await examine(boss, new URL(boss.url()).pathname);
  await examine(boss, '/admin/country-shares');

  // The application opens the browser of a person who is not signed in.
  const person = newPerson('Pia Person');
  const visitor = await (await browser.newContext()).newPage();
  await join(visitor, person);
  await visitor.context().clearCookies();
  await visitor.route(`${BACK}**`, (route) => route.fulfill({ body: 'Back at the application' }));
  const verifier = randomBytes(32).toString('base64url');
  const authorize = `/api/auth/oauth2/authorize?${new URLSearchParams({
    client_id: clientId,
    redirect_uri: BACK,
    response_type: 'code',
    scope: 'needs:read offline_access',
    state: 'state-1',
    resource: REST,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
  })}`;
  await open(visitor, authorize);
  await expect(visitor).toHaveURL(/\/sign-in\?next=/);
  await visitor.getByLabel('Email', { exact: true }).fill(person.email);
  await visitor.getByLabel('Password', { exact: true }).fill('correct horse battery');
  await visitor.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(visitor.getByRole('heading', { name: 'Connect Jobs agent?' })).toBeVisible();
  await expect(visitor.getByText('Search and read needs')).toBeVisible();
  const consent = new URL(visitor.url());
  await examine(visitor, consent.pathname + consent.search);
  await visitor.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(visitor.getByText('Back at the application')).toBeVisible();
  const answer = new URL(visitor.url()).searchParams;
  expect(answer.get('state')).toBe('state-1');

  const response = await fetch(`${APP_URL}/api/auth/oauth2/token`, {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: clientId,
      code: answer.get('code') ?? '',
      code_verifier: verifier,
      redirect_uri: BACK,
      resource: REST,
    }),
  });
  expect(response.status).toBe(200);
  const { access_token } = await response.json();
  const read = async () =>
    (await fetch(`${REST}/needs`, { headers: { authorization: `Bearer ${access_token}` } })).status;
  expect(await read()).toBe(200);
  const metadata = await fetch(`${APP_URL}/.well-known/oauth-protected-resource/api/mcp`);
  expect((await metadata.json()).resource).toBe(`${APP_URL}/api/mcp`);

  await open(page, `${partnerPath}/activity`);
  await expect(page.getByText('search_needs')).toBeVisible();
  for (const path of ['/partner', '/partner/new', partnerPath, `${partnerPath}/activity`]) {
    await examine(page, path);
  }

  await open(visitor, '/security');
  await expect(visitor.getByText('Jobs agent by Jobs Desk')).toBeVisible();
  await visitor.getByRole('button', { name: 'Remove Jobs agent' }).click();
  await visitor.getByRole('button', { name: 'Remove application' }).click();
  await expect(visitor.getByText('No application can act for you.')).toBeVisible();
  expect(await read()).toBe(401);

  await open(visitor, '/api/auth/oauth2/authorize?client_id=unknown');
  await expect(visitor.getByRole('heading', { name: 'The connection stopped' })).toBeVisible();
  await examine(visitor, '/oauth/error');
});
