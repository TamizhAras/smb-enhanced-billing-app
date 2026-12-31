import { expect, test } from '@playwright/test';
import { authHeaders, branchesFor, login, uniqueRunName } from '../fixtures/api';

test.describe('Customer mutation contracts', () => {
  test('creates, updates, searches, rejects duplicate email, and deletes an isolated customer', async ({ request }) => {
    test.skip(!process.env.E2E_MUTATIONS, 'Opt-in mutation test; set E2E_MUTATIONS=1 explicitly.');
    const session = await login(request);
    const headers = authHeaders(session);
    const email = `e2e-${Date.now()}@example.invalid`;
    let customerId: string | undefined;
    try {
      const createdResponse = await request.post('/api/customers', {
        headers,
        data: { name: uniqueRunName('Customer fixture'), email, phone: `900${Date.now().toString().slice(-7)}`, type: 'registered' }
      });
      expect(createdResponse.status(), await createdResponse.text()).toBe(201);
      const created = await createdResponse.json();
      customerId = created.data.id;
      expect(created.data.email).toBe(email);

      const read = await request.get(`/api/customers/${customerId}`, { headers });
      expect(read.ok()).toBeTruthy();
      expect((await read.json()).data.id).toBe(customerId);

      const duplicate = await request.post('/api/customers', {
        headers, data: { name: uniqueRunName('Duplicate customer'), email }
      });
      expect(duplicate.status()).toBe(400);

      const updated = await request.put(`/api/customers/${customerId}`, {
        headers, data: { notes: 'automation update', status: 'inactive' }
      });
      expect(updated.ok(), await updated.text()).toBeTruthy();
      expect((await updated.json()).data.status).toBe('inactive');

      const search = await request.get(`/api/customers/search/query?q=${encodeURIComponent(email)}`, { headers });
      expect(search.ok()).toBeTruthy();
      expect((await search.json()).data.some((row: any) => row.id === customerId)).toBeTruthy();
    } finally {
      if (customerId) {
        const deleted = await request.delete(`/api/customers/${customerId}`, { headers });
        expect(deleted.ok(), await deleted.text()).toBeTruthy();
      }
    }
  });

  test('scopes owner customer reads and metrics to a selected branch or all branches', async ({ request }) => {
    test.skip(!process.env.E2E_MUTATIONS, 'Opt-in mutation test; set E2E_MUTATIONS=1 explicitly.');
    const session = await login(request);
    const headers = authHeaders(session);
    const branches = await branchesFor(request, session);
    const baseBranch = branches[0];
    let branchId: string | undefined;
    let customerId: string | undefined;
    try {
      const createdBranch = await request.post('/api/branches', {
        headers, data: { name: uniqueRunName('Customer scope branch'), type: 'retail' }
      });
      expect(createdBranch.status(), await createdBranch.text()).toBe(201);
      branchId = (await createdBranch.json()).id;
      const email = `e2e-scope-${Date.now()}@example.invalid`;
      const createdCustomer = await request.post('/api/customers', {
        headers,
        data: { name: uniqueRunName('Scoped customer'), email, type: 'registered', branchId, totalSpent: 1234, totalOrders: 2 }
      });
      expect(createdCustomer.status(), await createdCustomer.text()).toBe(201);
      customerId = (await createdCustomer.json()).data.id;

      const selected = await request.get(`/api/customers?branchId=${branchId}`, { headers });
      expect(selected.ok(), await selected.text()).toBeTruthy();
      expect((await selected.json()).data.some((row: any) => row.id === customerId)).toBeTruthy();

      const base = await request.get(`/api/customers?branchId=${baseBranch.id}`, { headers });
      expect(base.ok(), await base.text()).toBeTruthy();
      expect((await base.json()).data.some((row: any) => row.id === customerId)).toBeFalsy();

      const all = await request.get('/api/customers?branchId=all', { headers });
      expect(all.ok(), await all.text()).toBeTruthy();
      expect((await all.json()).data.some((row: any) => row.id === customerId)).toBeTruthy();

      const search = await request.get(`/api/customers/search/query?q=${encodeURIComponent(email)}&branchId=${branchId}`, { headers });
      expect(search.ok(), await search.text()).toBeTruthy();
      expect((await search.json()).data.some((row: any) => row.id === customerId)).toBeTruthy();

      const stats = await request.get(`/api/customers/stats/summary?branchId=${branchId}`, { headers });
      expect(stats.ok(), await stats.text()).toBeTruthy();
      expect(Number((await stats.json()).data.totalCount)).toBeGreaterThanOrEqual(1);

      const top = await request.get(`/api/customers/analytics/top?branchId=${branchId}`, { headers });
      expect(top.ok(), await top.text()).toBeTruthy();
      expect((await top.json()).data.some((row: any) => row.id === customerId)).toBeTruthy();
    } finally {
      if (customerId) {
        const deleted = await request.delete(`/api/customers/${customerId}`, { headers });
        expect(deleted.ok(), await deleted.text()).toBeTruthy();
      }
      if (branchId) {
        const deleted = await request.delete(`/api/branches/${branchId}`, { headers });
        expect(deleted.ok(), await deleted.text()).toBeTruthy();
      }
    }
  });
});
