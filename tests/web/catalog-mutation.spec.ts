import { expect, test } from '../fixtures/auth';
import { authHeaders, login, uniqueRunName } from '../fixtures/api';

test.describe('Catalog UI mutation workflow', () => {
  test('creates a counted catalog product through the WebApp and cleans it up through the API', async ({ authenticatedPage: page, request }) => {
    test.skip(!process.env.E2E_MUTATIONS, 'Opt-in mutation test; set E2E_MUTATIONS=1 explicitly.');
    const session = await login(request);
    const headers = authHeaders(session);
    const productName = uniqueRunName('Catalog UI product');
    const barcode = `E2E-UI-CATALOG-${Date.now()}`;
    let productId: string | undefined;
    try {
      await page.goto('/catalog');
      await expect(page.getByRole('heading', { name: 'Catalog', exact: true })).toBeVisible();
      await page.getByLabel('Product name').fill(productName);
      await page.getByLabel('Selling unit').fill('piece');
      await page.getByLabel('Barcode (optional)').fill(barcode);
      await page.getByLabel('Default price (₹)').fill('49.95');
      await page.getByRole('button', { name: 'Add product', exact: true }).click();
      await expect(page.getByText(productName, { exact: true })).toBeVisible();

      const catalog = await request.get('/api/catalog', { headers });
      expect(catalog.ok(), await catalog.text()).toBeTruthy();
      const created = (await catalog.json()).find((row: any) => row.name === productName && row.barcode === barcode);
      expect(created).toBeTruthy();
      productId = created.productId;
      expect(Number(created.defaultPriceMinor)).toBe(4995);
    } finally {
      if (productId) {
        const deleted = await request.delete(`/api/catalog/products/${productId}`, { headers });
        expect(deleted.ok(), await deleted.text()).toBeTruthy();
      }
    }
  });
});
