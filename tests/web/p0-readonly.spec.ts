import { test } from '../fixtures/auth';
import { BillingPage } from '../pages/BillingPage';
import { CatalogPage } from '../pages/CatalogPage';
import { InventoryPage } from '../pages/InventoryPage';
import { PosAdminPage } from '../pages/PosAdminPage';

test.describe('P0 read-only module coverage', () => {
  test('billing loads invoice, payment, and analytics tabs', async ({ authenticatedPage: page }) => {
    const billing = new BillingPage(page);
    await billing.goto();
    await billing.expectLoaded();
    await billing.expectInvoicesTab();

    await billing.openTab('Payments');
    await billing.expectLoaded();
    await billing.expectPaymentsTab();

    await billing.openTab('Analytics');
    await billing.expectLoaded();
    await billing.expectAnalyticsTab();

    await billing.openTab('Invoices');
    await billing.expectLoaded();
    await billing.expectInvoicesTab();
  });

  test('inventory loads summary and supports a non-destructive search', async ({ authenticatedPage: page }) => {
    const inventory = new InventoryPage(page);
    await inventory.goto();
    await inventory.expectLoaded();
    await inventory.searchInput.fill('QA');
    await inventory.searchInput.fill('');
    await inventory.expectLoaded();
  });

  test('catalog and POS administration expose their operational sections', async ({ authenticatedPage: page }) => {
    const catalog = new CatalogPage(page);
    await catalog.goto();
    await catalog.expectLoaded();

    const posAdmin = new PosAdminPage(page);
    await posAdmin.goto();
    await posAdmin.expectLoaded();
  });
});
