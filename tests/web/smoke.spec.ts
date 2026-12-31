import { test, expect } from '../fixtures/auth';

test.describe('WebApp smoke coverage', () => {
  test('authenticated owner can load the dashboard reporting surface', async ({ authenticatedPage: page }) => {
    await expect(page.getByRole('heading', { name: 'Owner Dashboard' })).toBeVisible();
    await expect(page.getByText('POS reconciliation')).toBeVisible();
    await expect(page.getByText('Failed to fetch dashboard data')).toHaveCount(0);
    await expect(page.getByText('Billing variance')).toBeVisible();
  });

  test('analytics consumes the shared POS reconciliation feed', async ({ authenticatedPage: page }) => {
    await page.goto('/analytics');
    await expect(page.getByRole('heading', { name: 'Business Analytics' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'POS reconciliation' })).toBeVisible();
    await expect(page.getByText('POS revenue')).toBeVisible();
    await expect(page.getByText('Payments', { exact: true })).toBeVisible();
    await expect(page.getByText('Billing variance')).toBeVisible();
    await expect(page.getByText('Failed to load analytics from backend')).toHaveCount(0);
  });

  test('catalog and POS Operations load without request errors', async ({ authenticatedPage: page }) => {
    await page.goto('/catalog');
    await expect(page.getByRole('heading', { name: 'Catalog', exact: true })).toBeVisible();
    await expect(page.getByText('Catalog request failed')).toHaveCount(0);

    await page.goto('/pos-admin');
    await expect(page.getByRole('heading', { name: 'POS Operations' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Checkout policies' })).toBeVisible();
    await expect(page.getByText('Failed to load POS data')).toHaveCount(0);
  });

  test('all authenticated WebApp modules are directly navigable', async ({ authenticatedPage: page }) => {
    const routes = [
      '/dashboard', '/enhanced-billing', '/customers', '/tasks', '/inventory',
      '/catalog', '/pos-admin', '/staff', '/feedback', '/analytics',
      '/ai-insights', '/branches'
    ];

    for (const route of routes) {
      await page.goto(route);
      await expect(page.locator('main')).toBeVisible();
      await expect(page.getByText(/request failed|failed to load/i)).toHaveCount(0);
    }
  });

  test('owner can switch branch context and refresh reporting', async ({ authenticatedPage: page }) => {
    const branchToggle = page.getByRole('button', { name: /Main Branch|Anna Nagar Office|All Branches/ }).first();
    await branchToggle.click();

    const annaOption = page.getByRole('button', { name: /Anna Nagar Office/ }).last();
    if (await annaOption.isVisible().catch(() => false)) {
      await annaOption.click();
      await expect(page.getByText('Viewing: Anna Nagar Office')).toBeVisible();
      await expect(page.getByText('POS reconciliation')).toBeVisible();
    } else {
      test.info().annotations.push({ type: 'skip', description: 'Anna Nagar Office fixture is not present in this environment.' });
    }
  });
});
