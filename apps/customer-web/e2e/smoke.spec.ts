import { expect, test } from '@playwright/test';

test('home page renders the search form', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Where are you going?' })).toBeVisible();
  await expect(page.getByLabel('From')).toBeVisible();
  await expect(page.getByLabel('To')).toBeVisible();
  await expect(page.getByLabel('Travel date')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Search trips' })).toBeVisible();
  await expect(page.getByRole('img', { name: /logo/i }).first()).toBeVisible();
});

test('search results page renders filters', async ({ page }) => {
  await page.goto('/search?from=lusaka&to=ndola&date=2026-12-11&passengers=1');
  await expect(page.getByRole('heading', { name: /Lusaka to Ndola/i })).toBeVisible();
  await expect(page.getByText('Filters')).toBeVisible();
  await expect(page.getByLabel('Sort by')).toBeVisible();
});

test('sign-in page offers phone OTP', async ({ page }) => {
  await page.goto('/sign-in');
  await expect(page.getByRole('heading', { name: 'Sign in with your phone' })).toBeVisible();
  await expect(page.getByLabel('Mobile number')).toBeVisible();
});

test('offline shell page renders', async ({ page }) => {
  await page.goto('/offline');
  await expect(page.getByRole('heading', { name: 'You are offline' })).toBeVisible();
});

test('manifest is served', async ({ request }) => {
  const res = await request.get('/manifest.webmanifest');
  expect(res.ok()).toBeTruthy();
  const body = await res.json();
  expect(body.name).toBe('Bus-It');
  expect(body.icons.length).toBeGreaterThan(0);
});
