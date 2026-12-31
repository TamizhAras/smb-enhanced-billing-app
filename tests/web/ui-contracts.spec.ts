import { expect, test } from '../fixtures/auth';

test.describe('WebApp UI resilience contracts', () => {
  test('keeps catalog and POS administration directly navigable after a browser refresh', async ({ authenticatedPage: page }) => {
    await page.goto('/catalog');
    await expect(page.getByRole('heading', { name: 'Catalog', exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Catalog', exact: true })).toBeVisible();

    await page.goto('/pos-admin');
    await expect(page.getByRole('heading', { name: 'POS Operations' })).toBeVisible();
    await page.reload();
    await expect(page.getByRole('heading', { name: 'POS Operations' })).toBeVisible();
  });

  test('shows client-side registration validation without sending an incomplete request', async ({ authenticatedPage: page }) => {
    let registrationRequests = 0;
    await page.route('**/api/tenants/register', async route => {
      registrationRequests += 1;
      await route.continue();
    });
    await page.goto('/register');
    await page.getByPlaceholder('Your Business Name').fill('Automation validation org');
    await page.locator('#businessType').selectOption('grocery');
    await page.getByPlaceholder('Choose a username').fill('validation-user');
    await page.getByPlaceholder('At least 6 characters').fill('valid-password');
    await page.getByPlaceholder('Re-enter your password').fill('different-password');
    await page.getByRole('button', { name: /Create|Register|Get Started/i }).click();
    await expect(page.getByText('Passwords do not match')).toBeVisible();
    expect(registrationRequests).toBe(0);
  });

  test('renders an explicit dashboard error when the reconciliation API is unavailable', async ({ authenticatedPage: page }) => {
    await page.route('**/api/analytics/pos-summary/**', async route => {
      await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'unavailable' }) });
    });
    await page.goto('/dashboard');
    await expect(page.getByText(/Failed to fetch dashboard data/)).toBeVisible();
    await expect(page.getByText(/Showing demo data/)).toBeVisible();
  });

  test('renders an explicit inventory error when the API rejects the request', async ({ authenticatedPage: page }) => {
    await page.route('**/api/inventory**', async route => {
      await route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ error: 'Access denied' }) });
    });
    await page.goto('/inventory');
    await expect(page.getByRole('alert')).toContainText(/Access denied|Failed to fetch inventory/i);
  });

  test('uses the cached POS administration snapshot when the branch API is unavailable', async ({ authenticatedPage: page }) => {
    await page.goto('/pos-admin');
    await expect(page.getByRole('heading', { name: 'POS Operations' })).toBeVisible();
    await page.route('**/api/pos/branches/*/admin', (route) => route.abort('failed'));
    try {
      await page.reload();
      await expect(page.getByRole('alert')).toContainText('Offline: showing the last cached branch data.');
      await expect(page.getByRole('heading', { name: 'Branch transfers' })).toBeVisible();
    } finally {
      await page.unroute('**/api/pos/branches/*/admin').catch(() => undefined);
    }
  });

  test('renders explicit empty states for a branch with no POS activity', async ({ authenticatedPage: page }) => {
    await page.route('**/api/pos/branches/*/admin', async route => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          items: [],
          settings: { discountLimit: 0, partialPayments: false, upiId: '', crossBranchReturns: false },
          registers: [],
          movements: [],
          stockReports: [],
          shifts: [],
          returns: [],
          transfers: []
        })
      });
    });
    await page.goto('/pos-admin');
    await expect(page.getByText('No registers authorized for this branch.')).toBeVisible();
    await expect(page.getByText('No stock movements recorded.')).toBeVisible();
    await expect(page.getByText('No closed shifts synced.')).toBeVisible();
    await expect(page.getByText('No returns synced.')).toBeVisible();
    await expect(page.getByText('No branch transfers recorded.')).toBeVisible();
  });

  test('keeps the session scoped to the current browser tab', async ({ context }) => {
    const secondTab = await context.newPage();
    try {
      await secondTab.goto('/dashboard');
      await expect(secondTab).toHaveURL(/\/login$/);
      await expect(secondTab.getByRole('heading', { name: 'Welcome Back' })).toBeVisible();
    } finally {
      await secondTab.close();
    }
  });

  test('supports browser back and forward navigation across authenticated modules', async ({ authenticatedPage: page }) => {
    await page.goto('/catalog');
    await expect(page.getByRole('heading', { name: 'Catalog', exact: true })).toBeVisible();
    await page.goto('/inventory');
    await expect(page.getByRole('heading', { name: 'Inventory Management' })).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(/\/catalog$/);
    await expect(page.getByRole('heading', { name: 'Catalog', exact: true })).toBeVisible();
    await page.goForward();
    await expect(page).toHaveURL(/\/inventory$/);
    await expect(page.getByRole('heading', { name: 'Inventory Management' })).toBeVisible();
  });

  test('keeps the primary dashboard usable at a narrow viewport', async ({ authenticatedPage: page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/dashboard');
    await expect(page.getByRole('heading', { name: 'Owner Dashboard' })).toBeVisible();
    await expect(page.locator('main')).toBeVisible();
    await expect(page.getByText('POS reconciliation')).toBeVisible();
  });
});
