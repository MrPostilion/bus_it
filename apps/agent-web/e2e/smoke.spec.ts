import { expect, test } from '@playwright/test';

test('sign-in page renders', async ({ page }) => {
  await page.goto('/sign-in');
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await expect(page.getByLabel('Email')).toBeVisible();
  await expect(page.getByLabel('Password')).toBeVisible();
  await expect(page.getByRole('img', { name: /logo/i }).first()).toBeVisible();
});

test('sell tickets page is guarded when signed out', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveURL(/\/sign-in/);
});

test('booking lookup page is guarded when signed out', async ({ page }) => {
  await page.goto('/bookings');
  await expect(page).toHaveURL(/\/sign-in/);
});

test('shift page is guarded when signed out', async ({ page }) => {
  await page.goto('/shift');
  await expect(page).toHaveURL(/\/sign-in/);
});
