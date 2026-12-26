import { expect, test } from '@playwright/test';
import { bootstrapAdmin, fillSignIn, join, newPerson, setUpAuthenticator } from './helpers';

test('the first superadmin needs a strong sign-in, and can suspend a user', async ({
  browser,
  page,
}) => {
  test.setTimeout(90_000);
  const admin = newPerson('Ada Admin');
  const target = newPerson('Oscar Target');
  const other = await (await browser.newContext()).newPage();
  await join(other, target);

  await join(page, admin);
  await page.goto('/admin');
  await expect(
    page.getByRole('heading', { name: 'This area is for administrators' }),
  ).toBeVisible();

  expect(bootstrapAdmin(admin.email)).toContain('is now the global superadmin');
  expect(() => bootstrapAdmin(target.email)).toThrow(/already exists/);
  await page.goto('/admin');
  await expect(
    page.getByRole('heading', { name: 'Admin pages need a stronger sign-in' }),
  ).toBeVisible();

  await setUpAuthenticator(page, admin);
  await page.goto(`/admin/users?query=${encodeURIComponent(target.email)}`);
  await page.getByRole('button', { name: `Suspend ${target.name}` }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Suspend user' }).click();
  await expect(dialog.getByText('Write a reason with 5 characters or more.')).toBeVisible();
  await dialog.getByLabel('Reason').fill('Repeated spam');
  await dialog.getByRole('button', { name: 'Suspend user' }).click();
  await expect(page.getByRole('button', { name: `Restore ${target.name}` })).toBeVisible();

  // The session of the user ends immediately, and a new sign-in is not possible.
  await other.goto('/home');
  await expect(other).toHaveURL(/sign-in/);
  await fillSignIn(other, target.email);
  await expect(other.getByText('This account is suspended.')).toBeVisible();

  await page.goto('/admin/audit');
  await expect(page.getByText('Repeated spam')).toBeVisible();
  for (const path of ['/admin', '/admin/roles', '/admin/countries']) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.getByText('Something went wrong')).toHaveCount(0);
  }
  await expect(page.getByText('India')).toBeVisible();
});
