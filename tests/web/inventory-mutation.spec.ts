import { expect, test } from '../fixtures/auth';
import { authHeaders, login, uniqueRunName } from '../fixtures/api';

test.describe('Inventory UI mutation workflow', () => {
  test('creates an inventory item through the WebApp and removes the isolated fixture', async ({ authenticatedPage: page, request }) => {
    test.skip(!process.env.E2E_MUTATIONS, 'Opt-in mutation test; set E2E_MUTATIONS=1 explicitly.');
    const session = await login(request);
    const headers = authHeaders(session);
    const itemName = uniqueRunName('Inventory UI item');
    const sku = `E2E-UI-STOCK-${Date.now()}`;
    let itemId: string | undefined;
    try {
      await page.goto('/inventory');
      await expect(page.getByRole('heading', { name: 'Inventory Management' })).toBeVisible();
      await page.getByRole('button', { name: 'Add Item', exact: true }).click();
      await page.getByPlaceholder('Item name').fill(itemName);
      await page.getByPlaceholder('Category').fill('Automation');
      await page.getByPlaceholder('SKU').last().fill(sku);
      await page.getByPlaceholder('Selling Price').fill('25');
      await page.getByPlaceholder('Cost Price').fill('10');
      await page.getByPlaceholder('Initial Quantity').fill('3');
      await page.getByPlaceholder('Min Stock Level').fill('1');
      await page.getByRole('button', { name: 'Add Item', exact: true }).last().click();
      await expect(page.getByText(itemName, { exact: true })).toBeVisible();

      const inventory = await request.get('/api/inventory', { headers });
      expect(inventory.ok(), await inventory.text()).toBeTruthy();
      const created = (await inventory.json()).find((row: any) => row.name === itemName && row.sku === sku);
      expect(created).toBeTruthy();
      itemId = created.id;
      expect(Number(created.quantity)).toBe(3);
    } finally {
      if (itemId) {
        const deleted = await request.delete(`/api/inventory/${itemId}`, { headers });
        expect(deleted.ok(), await deleted.text()).toBeTruthy();
      }
    }
  });
});
