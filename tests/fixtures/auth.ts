import { expect, test as base, type Page } from '@playwright/test';

export const TEST_USERNAME = process.env.E2E_USERNAME || 'admin';
export const TEST_PASSWORD = process.env.E2E_PASSWORD || 'admin123';

type Fixtures = {
  authenticatedPage: Page;
};

export const test = base.extend<Fixtures>({
  authenticatedPage: async ({ page }, use) => {
    await page.goto('/login');
    await page.getByLabel('Username').fill(TEST_USERNAME);
    await page.getByLabel('Password').fill(TEST_PASSWORD);
    await page.getByRole('button', { name: 'Sign In' }).click();
    await page.waitForURL(/\/dashboard$/);
    await expect(page.getByRole('heading', { name: 'Owner Dashboard' })).toBeVisible();
    await use(page);
  }
});

export { expect };
