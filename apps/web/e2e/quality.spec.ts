import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { join, newPerson } from './helpers';

const PUBLIC = [
  '/',
  '/sign-in',
  '/sign-up',
  '/forgot-password',
  '/verify-email',
  '/terms',
  '/privacy',
  '/rules',
];
const SIGNED_IN = ['/home', '/profile', '/security', '/organisations', '/organisations/new'];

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
    await page.goto(path);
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
