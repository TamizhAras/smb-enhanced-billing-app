import { expect, test } from '../fixtures/auth';
import { authHeaders, login, uniqueRunName } from '../fixtures/api';

test.describe('Customer UI mutation workflow', () => {
  test('creates and searches a customer through the WebApp', async ({ authenticatedPage: page, request }) => {
    test.skip(!process.env.E2E_MUTATIONS, 'Opt-in mutation test; set E2E_MUTATIONS=1 explicitly.');
    const session = await login(request);
    const headers = authHeaders(session);
    const name = uniqueRunName('UI customer');
    const email = `ui-${Date.now()}@example.invalid`;
    let customerId: string | undefined;
    try {
      await page.goto('/customers');
      await expect(page.getByRole('heading', { name: 'Customer Management' })).toBeVisible();
      await page.getByRole('button', { name: 'Add Customer' }).first().click();
      await page.getByPlaceholder('Enter customer name').fill(name);
      await page.getByPlaceholder('Enter email address').fill(email);
      await page.getByPlaceholder('Enter phone number').fill(`901${Date.now().toString().slice(-7)}`);
      await page.getByRole('button', { name: 'Add Customer' }).last().click();
      await expect(page.getByText(name)).toBeVisible();

      const list = await request.get('/api/customers', { headers });
      expect(list.ok()).toBeTruthy();
      const customers = await list.json();
      customerId = customers.data.find((customer: any) => customer.email === email)?.id;
      expect(customerId).toBeTruthy();

      await page.getByPlaceholder('Search customers by name, email, or phone...').fill(email);
      await expect(page.getByText(email)).toBeVisible();
    } finally {
      if (customerId) {
        const deleted = await request.delete(`/api/customers/${customerId}`, { headers });
        expect(deleted.ok(), await deleted.text()).toBeTruthy();
      }
    }
  });
});
