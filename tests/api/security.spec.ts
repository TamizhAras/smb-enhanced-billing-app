import { expect, test } from '@playwright/test';
import { authHeaders, branchesFor, login } from '../fixtures/api';

test.describe('Authentication and tenant security contracts', () => {
  test('rejects missing and invalid bearer tokens', async ({ request }) => {
    expect((await request.get('/api/inventory')).status()).toBe(401);
    expect((await request.get('/api/inventory', { headers: { Authorization: 'Bearer invalid-token' } })).status()).toBe(403);
    expect((await request.get('/api/pos/register/snapshot')).status()).toBe(401);
  });

  test('rejects another tenant in branch and reporting paths', async ({ request }) => {
    const session = await login(request);
    const wrongTenant = '00000000-0000-0000-0000-000000000000';
    const headers = authHeaders(session);
    expect((await request.get(`/api/branches/${wrongTenant}`, { headers })).status()).toBe(403);
    expect((await request.get(`/api/analytics/pos-summary/${wrongTenant}`, { headers })).status()).toBe(403);
    expect((await request.get(`/api/catalog?tenantId=${wrongTenant}`, { headers })).status()).toBe(403);
  });

  test('does not expose POS administration for a branch outside the owner tenant', async ({ request }) => {
    const owner = await login(request);
    const headers = authHeaders(owner);
    const foreignLogin = await request.post('/api/auth/login', { data: { username: 'abcadmin', password: 'abc123' } });
    expect(foreignLogin.ok()).toBeTruthy();
    const foreign = await foreignLogin.json();
    const foreignBranch = (await branchesFor(request, foreign))[0];
    const response = await request.get(`/api/pos/branches/${foreignBranch.id}/admin`, { headers });
    expect(response.status()).toBe(404);
  });

  test('keeps authenticated branch context available for scoped tests', async ({ request }) => {
    const session = await login(request);
    const branches = await branchesFor(request, session);
    expect(branches.length).toBeGreaterThan(0);
    expect(branches.some((branch: any) => branch.id === session.user.branchId || session.user.role === 'owner')).toBeTruthy();
  });

  test('enforces owner-only administration for a branch manager', async ({ request }) => {
    const loginResponse = await request.post('/api/auth/login', { data: { username: 'manager1', password: 'manager123' } });
    expect(loginResponse.ok()).toBeTruthy();
    const session = await loginResponse.json();
    const headers = authHeaders(session);
    expect(session.user.role).toBe('manager');
    expect((await request.get('/api/inventory', { headers })).ok()).toBeTruthy();
    expect((await request.get('/api/catalog', { headers })).status()).toBe(403);
    expect((await request.post('/api/branches', { headers, data: { name: 'unauthorized' } })).status()).toBe(403);
  });

  test('rejects foreign-tenant branch IDs on customer, invoice, and inventory writes', async ({ request }) => {
    const owner = await login(request);
    const headers = authHeaders(owner);
    const foreignLogin = await request.post('/api/auth/login', { data: { username: 'abcadmin', password: 'abc123' } });
    expect(foreignLogin.ok()).toBeTruthy();
    const foreign = await foreignLogin.json();
    const foreignBranch = (await branchesFor(request, foreign))[0];
    expect(foreignBranch).toBeTruthy();

    expect((await request.post('/api/customers', {
      headers, data: { name: `Rejected foreign customer ${Date.now()}`, branchId: foreignBranch.id }
    })).status()).toBe(400);
    expect((await request.post('/api/invoices', {
      headers,
      data: { invoiceNumber: `REJECT-${Date.now()}`, branchId: foreignBranch.id, customerName: 'Rejected', items: [{ description: 'x', quantity: 1, rate: 1, amount: 1 }], subtotal: 1, totalAmount: 1, taxAmount: 0, paidAmount: 0, outstandingAmount: 1 }
    })).status()).toBe(400);
    expect((await request.post('/api/inventory', {
      headers, data: { name: `Rejected foreign inventory ${Date.now()}`, sku: `REJECT-${Date.now()}`, category: 'test', quantity: 1, branch_id: foreignBranch.id }
    })).status()).toBe(400);
  });
});
