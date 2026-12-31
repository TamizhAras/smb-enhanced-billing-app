import { expect, test } from '@playwright/test';

test.describe('WebApp authentication UI', () => {
  test('shows a generic error for invalid credentials', async ({ page }) => {
    await page.goto('/login');
    await page.getByLabel('Username').fill(`unknown-${Date.now()}`);
    await page.getByLabel('Password').fill('not-the-password');
    await page.getByRole('button', { name: 'Sign In' }).click();
    await expect(page.getByText('Invalid credentials')).toBeVisible();
    await expect(page).toHaveURL(/\/login$/);
  });

  test('redirects unauthenticated users away from protected routes', async ({ page }) => {
    await page.goto('/dashboard');
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByRole('heading', { name: 'Welcome Back' })).toBeVisible();
  });

  test('clears the session and returns to login on logout', async ({ page }) => {
    await page.goto('/login');
    await page.getByLabel('Username').fill(process.env.E2E_USERNAME || 'admin');
    await page.getByLabel('Password').fill(process.env.E2E_PASSWORD || 'admin123');
    await page.getByRole('button', { name: 'Sign In' }).click();
    await page.waitForURL(/\/dashboard$/);
    await page.getByRole('button', { name: 'Logout' }).click();
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByRole('heading', { name: 'Welcome Back' })).toBeVisible();
  });
});
