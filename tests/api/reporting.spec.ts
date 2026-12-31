import { test, expect } from '@playwright/test';

test.describe('Shared reporting API', () => {
  test('returns branch-scoped POS, billing, inventory, and shift reconciliation', async ({ request }) => {
    const login = await request.post('/api/auth/login', {
      data: { username: process.env.E2E_USERNAME || 'admin', password: process.env.E2E_PASSWORD || 'admin123' }
    });
    expect(login.ok()).toBeTruthy();
    const session = await login.json();
    const headers = { Authorization: `Bearer ${session.token}` };

    const branchesResponse = await request.get(`/api/branches/${session.user.tenantId}`, { headers });
    expect(branchesResponse.ok()).toBeTruthy();
    const branches = await branchesResponse.json();
    expect(Array.isArray(branches)).toBeTruthy();
    expect(branches.length).toBeGreaterThan(0);

    const branch = branches.find((candidate: any) => candidate.name === (process.env.E2E_BRANCH_NAME || 'Anna Nagar Office')) || branches[0];
    const summaryResponse = await request.get(`/api/analytics/pos-summary/${session.user.tenantId}?branchId=${encodeURIComponent(branch.id)}`, { headers });
    expect(summaryResponse.ok()).toBeTruthy();
    const summary = await summaryResponse.json();
    expect(summary.branches).toHaveLength(1);
    expect(summary.branches[0].branchId).toBe(branch.id);

    const totals = summary.totals;
    expect(typeof totals.posSaleCount).toBe('number');
    expect(typeof totals.posSalesRevenue).toBe('number');
    expect(typeof totals.posPaymentTotal).toBe('number');
    expect(typeof totals.posRefundTotal).toBe('number');
    expect(typeof totals.stockMovementCount).toBe('number');
    expect(typeof totals.shiftDifferenceCount).toBe('number');
    expect(totals.reconciliation).toEqual(expect.objectContaining({
      revenueDifference: expect.any(Number),
      billingDifference: expect.any(Number),
      stockReviewCount: expect.any(Number),
      shiftDifferenceCount: expect.any(Number)
    }));
  });

  test('rejects access to another tenant reporting data', async ({ request }) => {
    const login = await request.post('/api/auth/login', {
      data: { username: process.env.E2E_USERNAME || 'admin', password: process.env.E2E_PASSWORD || 'admin123' }
    });
    const session = await login.json();
    const response = await request.get('/api/analytics/pos-summary/00000000-0000-0000-0000-000000000000', {
      headers: { Authorization: `Bearer ${session.token}` }
    });
    expect(response.status()).toBe(403);
  });

  test('keeps all-branch totals consistent with the sum of branch-filtered feeds', async ({ request }) => {
    const login = await request.post('/api/auth/login', {
      data: { username: process.env.E2E_USERNAME || 'admin', password: process.env.E2E_PASSWORD || 'admin123' }
    });
    expect(login.ok()).toBeTruthy();
    const session = await login.json();
    const headers = { Authorization: `Bearer ${session.token}` };
    const branchesResponse = await request.get(`/api/branches/${session.user.tenantId}`, { headers });
    expect(branchesResponse.ok()).toBeTruthy();
    const branches = await branchesResponse.json();
    expect(branches.length).toBeGreaterThan(0);

    const allResponse = await request.get(`/api/analytics/pos-summary/${session.user.tenantId}`, { headers });
    expect(allResponse.ok()).toBeTruthy();
    const all = await allResponse.json();
    expect(all.branches.length).toBe(branches.length);

    const branchFeeds = await Promise.all(branches.map(async (branch: any) => {
      const response = await request.get(`/api/analytics/pos-summary/${session.user.tenantId}?branchId=${encodeURIComponent(branch.id)}`, { headers });
      expect(response.ok(), `branch ${branch.id}`).toBeTruthy();
      return response.json();
    }));
    for (const key of ['totalRevenue', 'posSalesRevenue', 'posPaymentTotal', 'posRefundTotal', 'posSaleCount', 'posReturnCount', 'stockMovementCount', 'closedShiftCount']) {
      const sum = branchFeeds.reduce((value, feed) => value + Number(feed.totals[key] || 0), 0);
      expect(Number(all.totals[key] || 0), key).toBe(sum);
    }
  });
});
