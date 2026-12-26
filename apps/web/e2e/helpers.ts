import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { expect, type Page } from '@playwright/test';
import { totpCode } from '../../../packages/core/test/helpers/totp';
import { CONTACT_DATA_KEY, DATABASE_URL, MAILPIT_URL } from './settings';

export const PASSWORD = 'correct horse battery';
export type Person = { name: string; email: string };

export const newPerson = (name: string): Person => ({
  name,
  email: `e2e-${randomUUID()}@example.com`,
});

/** Finds the link in the newest email to this address. */
export async function emailLink(to: string): Promise<string> {
  let link: string | undefined;
  await expect(async () => {
    const query = encodeURIComponent(`to:"${to}"`);
    const found = await (await fetch(`${MAILPIT_URL}/api/v1/search?query=${query}`)).json();
    const id = found.messages[0]?.ID;
    expect(id).toBeTruthy();
    const message = await (await fetch(`${MAILPIT_URL}/api/v1/message/${id}`)).json();
    link = /https?:\/\/\S+/.exec(message.Text)?.[0];
    expect(link).toBeTruthy();
  }).toPass({ timeout: 10_000 });
  return link as string;
}

export async function signUp(page: Page, person: Person): Promise<void> {
  await page.goto('/sign-up');
  await page.getByLabel('Name', { exact: true }).fill(person.name);
  await page.getByLabel('Email', { exact: true }).fill(person.email);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByLabel('Country').selectOption('IN');
  await page.getByLabel('I am 18 years old or more.').check();
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByText('Check your email')).toBeVisible();
}

export async function fillSignIn(page: Page, email: string, password = PASSWORD): Promise<void> {
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
}

/** Signs up, opens the link in the email and signs in. */
export async function join(page: Page, person: Person): Promise<void> {
  await signUp(page, person);
  await page.goto(await emailLink(person.email));
  await expect(page.getByRole('heading', { name: 'Your email is confirmed' })).toBeVisible();
  await page.goto('/sign-in');
  await fillSignIn(page, person.email);
  await page.waitForURL('**/home');
}

/** Sets up an authenticator app, then signs in again with a code. */
export async function setUpAuthenticator(page: Page, person: Person): Promise<() => string> {
  await page.goto('/security');
  await page.getByRole('button', { name: 'Set up app' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await dialog.getByRole('button', { name: 'Continue' }).click();
  const secret = (await dialog.getByTestId('totp-secret').innerText()).replace(/\s/g, '');
  const code = () => totpCode(`otpauth://totp/x?secret=${secret}`);
  await dialog.getByLabel('Code from the app').fill(code());
  await dialog.getByRole('button', { name: 'Confirm code' }).click();
  await dialog.getByRole('button', { name: 'I saved them. Sign in again' }).click();
  await page.waitForURL('**/sign-in?**');
  await fillSignIn(page, person.email);
  await page.waitForURL('**/two-factor**');
  await page.getByLabel('Code', { exact: true }).fill(code());
  await page.getByRole('button', { name: 'Confirm and sign in' }).click();
  await page.waitForURL('**/security');
  return code;
}

/** Runs the real command that makes the first global superadmin. */
export function bootstrapAdmin(email: string): string {
  const api = fileURLToPath(new URL('../../api', import.meta.url));
  const args = ['--import', 'tsx', '--conditions=dh-source', 'src/cli/bootstrap.ts'];
  return execFileSync(process.execPath, [...args, '--email', email], {
    cwd: api,
    encoding: 'utf8',
    env: { ...process.env, DATABASE_URL, CONTACT_DATA_KEY },
  });
}
