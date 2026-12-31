import { expect, test } from '@playwright/test';
import { authHeaders, branchesFor, login } from '../fixtures/api';

test.describe('POS shift synchronization contracts', () => {
  test('accepts an exact shift replay and rejects an altered payload', async ({ request }) => {
    test.skip(!process.env.E2E_MUTATIONS, 'Opt-in mutation test; set E2E_MUTATIONS=1 explicitly.');
    const session = await login(request);
    const headers = authHeaders(session);
    const branch = (await branchesFor(request, session))[0];
    let registerId: string | undefined;
    try {
      const paired = await request.post(`/api/pos/branches/${branch.id}/registers`, { headers, data: { name: `Shift contract ${Date.now()}` } });
      expect(paired.status(), await paired.text()).toBe(201);
      const register = await paired.json();
      registerId = register.id;
      const registerHeaders = { Authorization: `Bearer ${register.token}` };
      const opened = new Date(Date.now() - 60_000).toISOString();
      const closed = new Date().toISOString();
      const shift = {
        id: crypto.randomUUID(), opened, closed, openingMinor: 1000,
        cashRefundsMinor: 0, cashSalesMinor: 0, upiSalesMinor: 0, cashAdjustmentsMinor: 300,
        movements: [
          { amountMinor: 500, reason: 'Cash drawer top-up', created: opened },
          { amountMinor: -200, reason: 'Supplier change', created: closed }
        ],
        // A counted cash variance is allowed when a reason is supplied.
        countedMinor: 1300, reason: 'Drawer was counted after the cash movements.'
      };
      const first = await request.post('/api/pos/register/shifts', { headers: registerHeaders, data: shift });
      expect(first.ok(), await first.text()).toBeTruthy();
      expect((await first.json()).id).toBe(shift.id);

      const replay = await request.post('/api/pos/register/shifts', { headers: registerHeaders, data: shift });
      expect(replay.ok(), await replay.text()).toBeTruthy();
      expect((await replay.json()).id).toBe(shift.id);

      const altered = await request.post('/api/pos/register/shifts', {
        headers: registerHeaders, data: { ...shift, countedMinor: 900, reason: 'altered replay' }
      });
      expect(altered.status()).toBe(409);

      const admin = await request.get(`/api/pos/branches/${branch.id}/admin`, { headers });
      expect(admin.ok(), await admin.text()).toBeTruthy();
      const data = await admin.json();
      const stored = data.shifts.find((entry: any) => entry.id === shift.id);
      expect(stored).toBeTruthy();
      expect(stored.payload.cashAdjustmentsMinor).toBe(300);
      expect(stored.payload.movements).toHaveLength(2);

      const analytics = await request.get(`/api/analytics/pos-summary/${session.user.tenantId}?branchId=${encodeURIComponent(branch.id)}`, { headers });
      expect(analytics.ok(), await analytics.text()).toBeTruthy();
      const totals = (await analytics.json()).totals;
      expect(totals.closedShiftCount).toBeGreaterThanOrEqual(1);
      expect(typeof totals.shiftDifferenceCount).toBe('number');
      expect(totals.reconciliation).toEqual(expect.objectContaining({ shiftDifferenceCount: expect.any(Number) }));

      const invalidDiscrepancy = await request.post('/api/pos/register/shifts', {
        headers: registerHeaders, data: { ...shift, id: crypto.randomUUID(), countedMinor: 900, reason: '' }
      });
      expect(invalidDiscrepancy.status()).toBe(400);
    } finally {
      if (registerId) await request.patch(`/api/pos/branches/${branch.id}/registers/${registerId}/revoke`, { headers, data: {} });
    }
  });
});
