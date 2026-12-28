import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { type ApiClient, createApiClient, type NeedInput } from '@dh/api/client';
import { expect, type Page } from '@playwright/test';
import { totpCode } from '../../../packages/core/test/helpers/totp';
import { APP_URL, CONTACT_DATA_KEY, DATABASE_URL, MAILPIT_URL } from './settings';

export const PASSWORD = 'correct horse battery';
export type Person = { name: string; email: string };

export const newPerson = (name: string): Person => ({
  name,
  email: `e2e-${randomUUID()}@example.com`,
});

/** Finds a text in the newest email to this address. */
async function inEmail(to: string, pattern: RegExp): Promise<string> {
  let found: string | undefined;
  await expect(async () => {
    const query = encodeURIComponent(`to:"${to}"`);
    const list = await (await fetch(`${MAILPIT_URL}/api/v1/search?query=${query}`)).json();
    const id = list.messages[0]?.ID;
    expect(id).toBeTruthy();
    const message = await (await fetch(`${MAILPIT_URL}/api/v1/message/${id}`)).json();
    found = pattern.exec(message.Text)?.[0];
    expect(found).toBeTruthy();
  }).toPass({ timeout: 15_000 });
  return found as string;
}
export const emailLink = (to: string) => inEmail(to, /https?:\/\/\S+/);
export const emailCode = (to: string) => inEmail(to, /\b\d{6}\b/);

/** Uses the API as the signed-in person of the page. It prepares data for a test. */
export async function apiOf(page: Page): Promise<ApiClient> {
  const cookies = await page.context().cookies(APP_URL);
  const cookie = cookies.map(({ name, value }) => `${name}=${value}`).join('; ');
  return createApiClient({ baseUrl: APP_URL, headers: { cookie, origin: APP_URL } });
}

export const needInput = (title: string): NeedInput => ({
  type: 'service',
  title,
  description: 'We look for a team that can install it in our three offices.',
  category: 'Software',
  countryCode: 'IN',
  city: 'Pune',
  remote: true,
  rewardType: 'both',
  acceptedFee: 10_000,
  successFee: 6_000_000,
  successConditions: 'The contract is signed.',
  endsAt: new Date(Date.now() + 20 * 86_400_000).toISOString(),
});

export async function publishNeed(page: Page, title: string): Promise<string> {
  const api = await apiOf(page);
  const { data } = await api.needs.create(needInput(title));
  await api.needs.submit(data.id);
  return data.id;
}

/** Buys a plan with the test provider. Without it, a person cannot refer. */
export async function buyPlan(page: Page): Promise<void> {
  const api = await apiOf(page);
  const { data } = await api.plan.checkout();
  await api.testCheckout.complete(data.paymentId, 'paid');
}

/**
 * Opens a page and waits for all its parts. Next.js first sends a part in a hidden element, then
 * moves it. During that time, a test can find the same text two times.
 */
export async function open(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await settled(page);
}
/** Use it after a form or a link that loads a new page. */
export async function settled(page: Page): Promise<void> {
  await expect(page.locator('body > div[hidden][id^="S:"]')).toHaveCount(0);
}

/** Frees the memory of a tab that waits. A small computer stops tabs if there are too many. */
export const rest = (page: Page) => page.goto('about:blank');

export async function signUp(page: Page, person: Person): Promise<void> {
  await open(page, '/sign-up');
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
  await open(page, await emailLink(person.email));
  await expect(page.getByRole('heading', { name: 'Your email is confirmed' })).toBeVisible();
  await open(page, '/sign-in');
  await fillSignIn(page, person.email);
  await page.waitForURL('**/home');
}

/** Sets up an authenticator app, then signs in again with a code. */
export async function setUpAuthenticator(page: Page, person: Person): Promise<() => string> {
  await open(page, '/security');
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

/** Adds a role for India to the signed-in person of the page. */
export async function grantRole(page: Page, role: string): Promise<void> {
  const { user } = (await (await apiOf(page)).me()).data;
  const args = ['--import', 'tsx', '--conditions=dh-source', 'e2e/grant-role.ts'];
  execFileSync(process.execPath, [...args, user.id, role, 'IN'], {
    cwd: fileURLToPath(new URL('..', import.meta.url)),
  });
}

/** Verifies the phone of the signed-in person of the page. The browser tests cannot read an SMS. */
export async function verifyPhone(page: Page): Promise<void> {
  const { user } = (await (await apiOf(page)).me()).data;
  const args = ['--import', 'tsx', '--conditions=dh-source', 'e2e/verify-phone.ts'];
  execFileSync(process.execPath, [...args, user.id], {
    cwd: fileURLToPath(new URL('..', import.meta.url)),
  });
}

/** Examines WCAG 2.2 AA and the page width in both themes. */
export async function examine(page: Page, path: string): Promise<void> {
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    await open(page, path);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    const { violations } = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    const found = violations.map(({ id, nodes }) => `${id}: ${nodes[0]?.html}`);
    expect.soft(found, `${path} ${colorScheme}`).toEqual([]);
    const extra = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect.soft(extra, `${path} has a sideways scroll`).toBeLessThanOrEqual(0);
  }
}
