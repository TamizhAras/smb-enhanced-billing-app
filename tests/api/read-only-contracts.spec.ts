import { expect, test, type APIRequestContext } from '@playwright/test';

type Session = {
  token: string;
  user: { tenantId: string; branchId: string };
};

async function signIn(request: APIRequestContext): Promise<Session> {
  const response = await request.post('/api/auth/login', {
    data: {
      username: process.env.E2E_USERNAME || 'admin',
      password: process.env.E2E_PASSWORD || 'admin123'
    }
  });
  expect(response.ok()).toBeTruthy();
  return response.json();
}

test.describe('Read-only module API contracts', () => {
  test('inventory, catalog, invoices, and invoice stats return stable payloads', async ({ request }) => {
    const session = await signIn(request);
    const headers = { Authorization: `Bearer ${session.token}` };
    const branchesResponse = await request.get(`/api/branches/${session.user.tenantId}`, { headers });
    expect(branchesResponse.ok()).toBeTruthy();
    const branches = await branchesResponse.json();
    expect(branches.length).toBeGreaterThan(0);
    const branchId = session.user.branchId || branches[0].id;

    const inventory = await request.get(`/api/inventory?branch=${encodeURIComponent(branchId)}`, { headers });
    expect(inventory.ok()).toBeTruthy();
    expect(Array.isArray(await inventory.json())).toBeTruthy();

    const inventoryStats = await request.get(`/api/inventory/stats/summary?branch=${encodeURIComponent(branchId)}`, { headers });
    expect(inventoryStats.ok()).toBeTruthy();
    expect(await inventoryStats.json()).toEqual(expect.objectContaining({
      total_items: expect.anything(),
      low_stock_count: expect.anything(),
      out_of_stock_count: expect.anything()
    }));

    const catalog = await request.get('/api/catalog', { headers });
    expect(catalog.ok()).toBeTruthy();
    expect(Array.isArray(await catalog.json())).toBeTruthy();

    const invoices = await request.get('/api/invoices?limit=5', { headers });
    expect(invoices.ok()).toBeTruthy();
    expect(await invoices.json()).toEqual(expect.objectContaining({
      success: true,
      data: expect.any(Array)
    }));

    const invoiceStats = await request.get('/api/invoices/stats/summary', { headers });
    expect(invoiceStats.ok()).toBeTruthy();
    expect(await invoiceStats.json()).toEqual(expect.objectContaining({
      success: true,
      data: expect.any(Object)
    }));

    const overdue = await request.get('/api/invoices/alerts/overdue', { headers });
    expect(overdue.ok()).toBeTruthy();
    expect(await overdue.json()).toEqual(expect.objectContaining({ success: true, data: expect.any(Array) }));

    const recurring = await request.get('/api/invoices/alerts/recurring', { headers });
    expect(recurring.ok()).toBeTruthy();
    expect(await recurring.json()).toEqual(expect.objectContaining({ success: true, data: expect.any(Array) }));
  });

  test('tenant, staff, customer, and billing metadata payloads omit secrets and preserve aliases', async ({ request }) => {
    const session = await signIn(request);
    const headers = { Authorization: `Bearer ${session.token}` };
    const tenant = await request.get('/api/tenants/current', { headers });
    expect(tenant.ok()).toBeTruthy();
    expect((await tenant.json()).id).toBe(session.user.tenantId);

    const users = await request.get(`/api/users/${session.user.tenantId}`, { headers });
    expect(users.ok()).toBeTruthy();
    const userRows = await users.json();
    expect(userRows.length).toBeGreaterThan(0);
    expect(userRows.every((row: any) => !Object.hasOwn(row, 'password_hash') && !Object.hasOwn(row, 'passwordHash'))).toBeTruthy();

    const customers = await request.get('/api/customers', { headers });
    expect(customers.ok()).toBeTruthy();
    expect((await customers.json()).data).toEqual(expect.any(Array));

    const taxRates = await request.get('/api/invoices/meta/tax-rates?activeOnly=false', { headers });
    expect(taxRates.ok()).toBeTruthy();
    const taxRows = (await taxRates.json()).data;
    expect(taxRows).toEqual(expect.any(Array));
    if (taxRows.length) expect(taxRows[0]).toEqual(expect.objectContaining({ tenantId: expect.any(String), isActive: expect.any(Boolean) }));

    const templates = await request.get('/api/invoices/meta/templates', { headers });
    expect(templates.ok()).toBeTruthy();
    expect((await templates.json()).data).toEqual(expect.any(Array));
  });

  test('AI insights and statistics return stable tenant-scoped payloads', async ({ request }) => {
    const session = await signIn(request);
    const headers = { Authorization: `Bearer ${session.token}` };
    const insightsResponse = await request.get('/api/insights', { headers });
    expect(insightsResponse.ok(), await insightsResponse.text()).toBeTruthy();
    const insights = await insightsResponse.json();
    expect(insights).toEqual(expect.objectContaining({ success: true, data: expect.any(Array) }));
    expect(insights.meta).toEqual(expect.objectContaining({ total: expect.any(Number), actionable: expect.any(Number) }));
    for (const insight of insights.data.slice(0, 5)) {
      expect(insight).toEqual(expect.objectContaining({ id: expect.any(String), type: expect.any(String), title: expect.any(String) }));
    }
    const aiSummary = insights.data.find((insight: any) => insight.type === 'ai-summary');
    if (aiSummary) {
      expect(aiSummary.data).toEqual(expect.objectContaining({ provider: 'openai', model: expect.any(String) }));
    }

    const statsResponse = await request.get('/api/insights/stats', { headers });
    expect(statsResponse.ok(), await statsResponse.text()).toBeTruthy();
    const stats = await statsResponse.json();
    expect(stats).toEqual(expect.objectContaining({ success: true }));
    expect(stats.data).toEqual(expect.objectContaining({ total: expect.any(Number), actionable: expect.any(Number), byType: expect.any(Object) }));
  });
});
