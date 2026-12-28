import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { apiOf, buyPlan, emailLink, join, newPerson, open, publishNeed } from './helpers';

const PUBLIC = [
  '/',
  '/sign-in',
  '/sign-up',
  '/forgot-password',
  '/verify-email',
  '/terms',
  '/privacy',
  '/rules',
  '/prices',
];
const SIGNED_IN = [
  '/home',
  '/profile',
  '/security',
  '/organisations',
  '/organisations/new',
  '/plan',
  '/payments',
  '/earnings',
  '/searches',
];

function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  return errors;
}

/** Examines WCAG 2.2 AA and the page width in both themes. */
async function examine(page: Page, path: string): Promise<void> {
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

test('the public pages obey the quality rules', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = watchErrors(page);
  for (const path of PUBLIC) await examine(page, path);
  expect(errors).toEqual([]);
});

test('the signed-in pages obey the quality rules', async ({ page }) => {
  test.setTimeout(120_000);
  await join(page, newPerson('Thandiwe Mokoena-Featherstonehaugh'));
  const errors = watchErrors(page);
  for (const path of SIGNED_IN) await examine(page, path);
  expect(errors).toEqual([]);
});

test('the pages of a referral obey the quality rules', async ({ browser, page }) => {
  test.setTimeout(240_000);
  const author = await (await browser.newContext()).newPage();
  await Promise.all([
    join(author, newPerson('Priya Nair')),
    join(page, newPerson('Thandiwe Mokoena-Featherstonehaugh')),
  ]);
  const title = 'An accounting system with an unusually-long-hyphenated-name for three offices';
  const needId = await publishNeed(author, title);
  const candidate = newPerson('Lakshminarayanan Venkatasubramanian');
  await buyPlan(page);
  const api = await apiOf(page);
  const referral = await api.needs.refer(needId, {
    ...candidate,
    note: 'This person did the same work before.',
    permissionConfirmed: true,
  });
  const consentPath = new URL(await emailLink(candidate.email)).pathname;
  const link = await api.needs.link(needId);
  const watched = [watchErrors(page), watchErrors(author)];
  for (const path of [
    '/home',
    '/needs',
    '/needs?type=service&country=IN&remote=true',
    '/needs/new',
    `/needs/${needId}`,
    `/needs/${needId}/refer`,
    '/referrals',
    '/plan',
    '/payments',
    `/referrals/${referral.data.id}`,
    consentPath,
  ]) {
    await examine(page, path);
  }
  const { user } = (await (await apiOf(author)).me()).data;
  await examine(page, `/profiles/person/${user.id}`);
  await examine(author, '/needs/mine');
  await examine(author, `/needs/${needId}`);
  await examine(author, `/r/${link.data.code}`);
  const checkout = await (await apiOf(author)).plan.checkout();
  await examine(author, new URL(checkout.data.url).pathname);
  expect(watched.flat()).toEqual([]);
});
