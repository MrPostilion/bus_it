import { expect, test } from '@playwright/test';

test('sign-in page renders', async ({ page }) => {
  await page.goto('/sign-in');
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await expect(page.getByLabel('Email')).toBeVisible();
  await expect(page.getByLabel('Password')).toBeVisible();
  await expect(page.getByRole('img', { name: /logo/i }).first()).toBeVisible();
});

test('trips page is guarded when signed out', async ({ page }) => {
  await page.goto('/trips');
  await expect(page).toHaveURL(/\/sign-in/);
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
});

test('cashier shifts page is guarded when signed out', async ({ page }) => {
  await page.goto('/shifts');
  await expect(page).toHaveURL(/\/sign-in/);
});

test('new trip page is guarded when signed out', async ({ page }) => {
  await page.goto('/trips/new');
  await expect(page).toHaveURL(/\/sign-in/);
});
