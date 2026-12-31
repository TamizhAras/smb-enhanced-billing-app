import { expect, test } from '../fixtures/auth';
import { authHeaders, login, uniqueRunName } from '../fixtures/api';

test.describe('Billing and inventory reconciliation', () => {
  test('deducts selected inventory stock when an invoice is created', async ({ authenticatedPage: page, request }) => {
    test.skip(!process.env.E2E_MUTATIONS, 'Opt-in mutation test; set E2E_MUTATIONS=1 explicitly.');
    const session = await login(request);
    const headers = authHeaders(session);
    const inventoryName = uniqueRunName('Invoice stock fixture');
    const sku = `E2E-BILL-STOCK-${Date.now()}`;
    let itemId: string | undefined;
    let invoiceId: string | undefined;
    try {
      const created = await request.post('/api/inventory', {
        headers,
        data: { name: inventoryName, sku, category: 'Automation', quantity: 5, min_stock_level: 1, cost_price: 10, selling_price: 25, branch_id: session.user.branchId }
      });
      expect(created.status(), await created.text()).toBe(201);
      itemId = (await created.json()).id;

      await page.goto('/enhanced-billing');
      await expect(page.getByRole('heading', { name: 'Enhanced Billing' })).toBeVisible();
      await page.getByRole('button', { name: 'New Invoice', exact: true }).click();
      await page.getByPlaceholder('Enter customer name').fill(uniqueRunName('Invoice inventory customer'));
      const itemSearch = page.getByPlaceholder('Search item or type description...');
      await itemSearch.fill(inventoryName);
      const suggestion = page.locator('button').filter({ hasText: inventoryName }).first();
      await expect(suggestion).toBeVisible();
      await suggestion.click();
      await page.getByPlaceholder('Qty').fill('2');
      await page.getByRole('button', { name: 'Create Invoice', exact: true }).click();
      await expect(page.getByRole('heading', { name: 'Create New Invoice' })).toHaveCount(0);

      // Invoice creation persists first, then the UI posts the stock adjustment.
      // Poll briefly so the assertion observes the completed reconciliation rather
      // than racing the follow-up adjustment request.
      await expect.poll(async () => {
        const inventory = await request.get(`/api/inventory/${itemId}`, { headers });
        expect(inventory.ok(), await inventory.text()).toBeTruthy();
        return Number((await inventory.json()).quantity);
      }, { timeout: 5000, intervals: [100, 250, 500] }).toBe(3);

      const invoices = await request.get('/api/invoices', { headers });
      expect(invoices.ok(), await invoices.text()).toBeTruthy();
      const createdInvoice = (await invoices.json()).data.find((invoice: any) => invoice.items?.some((line: any) => line.inventoryItemId === itemId));
      expect(createdInvoice, `invoice with inventory item ${itemId} was not found in billing`).toBeTruthy();
      invoiceId = createdInvoice.id;
    } finally {
      if (invoiceId) await request.delete(`/api/invoices/${invoiceId}`, { headers });
      if (itemId) await request.delete(`/api/inventory/${itemId}`, { headers });
    }
  });
});
