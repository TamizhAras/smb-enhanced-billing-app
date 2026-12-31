import { test, expect } from '../fixtures/auth';
import { authHeaders, login, uniqueRunName } from '../fixtures/api';

test.describe('Billing UI mutation workflow', () => {
  test('creates an invoice from the WebApp and exposes calculated totals', async ({ authenticatedPage: page, request }) => {
    test.setTimeout(60_000);
    test.skip(!process.env.E2E_MUTATIONS, 'Opt-in mutation test; set E2E_MUTATIONS=1 explicitly.');

    const customerName = uniqueRunName('UI billing fixture');
    const session = await login(request);
    const headers = authHeaders(session);
    let invoiceId: string | undefined;
    try {
      await page.goto('/enhanced-billing');
      await expect(page.getByRole('heading', { name: 'Enhanced Billing' })).toBeVisible();
      await page.getByRole('button', { name: 'New Invoice', exact: true }).click();
      await expect(page.getByRole('heading', { name: 'Create New Invoice' })).toBeVisible();

      await page.getByPlaceholder('Enter customer name').fill(customerName);
      await page.getByPlaceholder('Search item or type description...').fill('Automation UI fixture');
      await page.getByPlaceholder('Qty').fill('2');
      await page.getByPlaceholder('Rate').fill('100');
      await page.getByRole('button', { name: 'Create Invoice', exact: true }).click();

      await expect(page.getByRole('heading', { name: 'Create New Invoice' })).toHaveCount(0);
      await expect(page.getByText(customerName, { exact: true })).toBeVisible();

      const response = await request.get('/api/invoices', { headers });
      expect(response.ok()).toBeTruthy();
      const payload = await response.json();
      const created = payload.data.find((invoice: any) => invoice.customerName === customerName);
      expect(created).toBeTruthy();
      invoiceId = created.id;
      expect(Number(created.subtotal)).toBe(200);
      expect(Number(created.taxAmount)).toBe(36);
      expect(Number(created.totalAmount)).toBe(236);

      const row = page.locator('tr').filter({ hasText: customerName });
      await row.getByRole('button', { name: 'Record Payment' }).click();
      await expect(page.getByRole('heading', { name: 'Record Payment' })).toBeVisible();
      await page.getByPlaceholder(/Max:/).fill('50');
      await page.getByRole('button', { name: 'Record Payment', exact: true }).last().click();
      await expect(page.getByRole('heading', { name: 'Record Payment' })).toHaveCount(0);

      const afterPaymentResponse = await request.get(`/api/invoices/${invoiceId}`, { headers });
      const afterPayment = await afterPaymentResponse.json();
      expect(Number(afterPayment.data.paidAmount)).toBe(50);
      expect(Number(afterPayment.data.outstandingAmount)).toBe(186);
    } finally {
      if (invoiceId) {
        const deleted = await request.delete(`/api/invoices/${invoiceId}`, { headers });
        expect(deleted.ok(), await deleted.text()).toBeTruthy();
      }
    }
  });

  test('prevents a double-click from creating duplicate invoices', async ({ authenticatedPage: page, request }) => {
    test.setTimeout(60_000);
    test.skip(!process.env.E2E_MUTATIONS, 'Opt-in mutation test; set E2E_MUTATIONS=1 explicitly.');
    const customerName = uniqueRunName('UI duplicate guard');
    const session = await login(request);
    const headers = authHeaders(session);
    const invoiceIds: string[] = [];
    try {
      await page.goto('/enhanced-billing');
      await page.getByRole('button', { name: 'New Invoice', exact: true }).click();
      await page.getByPlaceholder('Enter customer name').fill(customerName);
      await page.getByPlaceholder('Search item or type description...').fill('Duplicate guard fixture');
      await page.getByPlaceholder('Qty').fill('1');
      await page.getByPlaceholder('Rate').fill('10');

      const createButton = page.getByRole('button', { name: 'Create Invoice', exact: true });
      await createButton.dblclick();
      await expect(page.getByText(customerName, { exact: true })).toBeVisible();

      const response = await request.get('/api/invoices', { headers });
      expect(response.ok()).toBeTruthy();
      const matches = (await response.json()).data.filter((invoice: any) => invoice.customerName === customerName);
      expect(matches).toHaveLength(1);
      invoiceIds.push(matches[0].id);
    } finally {
      for (const invoiceId of invoiceIds) {
        const deleted = await request.delete(`/api/invoices/${invoiceId}`, { headers });
        expect(deleted.ok(), await deleted.text()).toBeTruthy();
      }
    }
  });
});
