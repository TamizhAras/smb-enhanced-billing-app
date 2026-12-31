import { expect, test } from '@playwright/test';
import { authHeaders, branchesFor, login } from '../fixtures/api';

test.describe('POS cashier stock-report contracts', () => {
  test('records an idempotent cashier report and lets branch management resolve it without changing stock', async ({ request }) => {
    test.skip(!process.env.E2E_MUTATIONS, 'Opt-in mutation test; set E2E_MUTATIONS=1 explicitly.');
    const session = await login(request);
    const headers = authHeaders(session);
    const branch = (await branchesFor(request, session))[0];
    let registerId: string | undefined;
    try {
      const beforeAdmin = await request.get(`/api/pos/branches/${branch.id}/admin`, { headers });
      expect(beforeAdmin.ok(), await beforeAdmin.text()).toBeTruthy();
      const before = await beforeAdmin.json();
      const item = before.items.find((candidate: { id: string; kind: string }) => candidate.kind !== 'service');
      expect(item, 'A stocked item is required for the report fixture').toBeTruthy();
      const beforeStock = Number(item.stock);

      const paired = await request.post(`/api/pos/branches/${branch.id}/registers`, {
        headers, data: { name: `Stock report ${Date.now()}` }
      });
      expect(paired.status(), await paired.text()).toBe(201);
      const register = await paired.json();
      registerId = register.id;
      const registerHeaders = { Authorization: `Bearer ${register.token}` };
      const payload = {
        id: crypto.randomUUID(),
        itemId: item.id,
        observedQuantityMilli: 1000,
        reason: `Cashier counted a discrepancy ${Date.now()}`
      };

      const created = await request.post('/api/pos/register/stock-reports', { headers: registerHeaders, data: payload });
      expect(created.status(), await created.text()).toBe(201);
      expect(await created.json()).toEqual({ id: payload.id, duplicate: false });

      const replay = await request.post('/api/pos/register/stock-reports', { headers: registerHeaders, data: payload });
      expect(replay.ok(), await replay.text()).toBeTruthy();
      expect(await replay.json()).toEqual({ id: payload.id, duplicate: true });

      const altered = await request.post('/api/pos/register/stock-reports', {
        headers: registerHeaders, data: { ...payload, reason: 'Altered report details' }
      });
      expect(altered.status(), await altered.text()).toBe(409);

      const openAdmin = await request.get(`/api/pos/branches/${branch.id}/admin`, { headers });
      expect(openAdmin.ok(), await openAdmin.text()).toBeTruthy();
      const openReport = (await openAdmin.json()).stockReports.find((report: { id: string }) => report.id === payload.id);
      expect(openReport).toEqual(expect.objectContaining({
        id: payload.id, itemId: item.id, state: 'open', reason: payload.reason, reportedBy: expect.any(String)
      }));

      const resolved = await request.patch(`/api/pos/branches/${branch.id}/stock-reports/${payload.id}`, {
        headers, data: { state: 'resolved', note: 'Physical count scheduled and reviewed by branch manager' }
      });
      expect(resolved.ok(), await resolved.text()).toBeTruthy();
      expect(await resolved.json()).toEqual(expect.objectContaining({ id: payload.id, state: 'resolved' }));

      const afterAdmin = await request.get(`/api/pos/branches/${branch.id}/admin`, { headers });
      expect(afterAdmin.ok(), await afterAdmin.text()).toBeTruthy();
      const after = await afterAdmin.json();
      const report = after.stockReports.find((candidate: { id: string }) => candidate.id === payload.id);
      expect(report).toEqual(expect.objectContaining({ state: 'resolved', reviewNote: expect.stringContaining('Physical count') }));
      expect(Number(after.items.find((candidate: { id: string }) => candidate.id === item.id)?.stock)).toBe(beforeStock);
    } finally {
      if (registerId) await request.patch(`/api/pos/branches/${branch.id}/registers/${registerId}/revoke`, { headers, data: {} }).catch(() => undefined);
    }
  });
});
