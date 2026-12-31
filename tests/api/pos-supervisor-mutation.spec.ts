import { expect, test } from '@playwright/test';
import { authHeaders, branchesFor, login } from '../fixtures/api';

test.describe('POS supervisor approval contracts', () => {
  test('pairs a manager and records an authorized stock-override audit trail', async ({ request }) => {
    test.skip(!process.env.E2E_MUTATIONS, 'Opt-in mutation test; set E2E_MUTATIONS=1 explicitly.');
    const owner = await login(request);
    const headers = authHeaders(owner);
    const branch = (await branchesFor(request, owner))[0];
    let registerId: string | undefined;
    let itemId: string | undefined;
    let saleCommitted = false;
    let stockRestored = false;
    try {
      const operatorsResponse = await request.get(`/api/pos/branches/${branch.id}/operators`, { headers });
      expect(operatorsResponse.ok(), await operatorsResponse.text()).toBeTruthy();
      const operators = await operatorsResponse.json();
      const operator = operators.find((candidate: any) => candidate.role === 'manager');
      test.skip(!operator, 'A branch manager fixture is required for override coverage.');

      const adminBeforeResponse = await request.get(`/api/pos/branches/${branch.id}/admin`, { headers });
      expect(adminBeforeResponse.ok(), await adminBeforeResponse.text()).toBeTruthy();
      const before = await adminBeforeResponse.json();
      const item = before.items.find((candidate: any) => candidate.kind !== 'service' && candidate.kind !== 'measured' && Number(candidate.priceMinor) > 0);
      expect(item, 'a countable, priced item is required for override coverage').toBeTruthy();
      itemId = item.id;
      const baselineStock = Number(item.stock);

      const paired = await request.post(`/api/pos/branches/${branch.id}/registers`, {
        headers, data: { name: `Supervisor approval ${Date.now()}`, operatorId: operator.id }
      });
      expect(paired.status(), await paired.text()).toBe(201);
      const register = await paired.json();
      registerId = register.id;
      const registerHeaders = { Authorization: `Bearer ${register.token}` };
      const snapshotResponse = await request.get('/api/pos/register/snapshot', { headers: registerHeaders });
      expect(snapshotResponse.ok(), await snapshotResponse.text()).toBeTruthy();
      const snapshot = await snapshotResponse.json();
      expect(snapshot.operatorRole).toBe('manager');
      expect(snapshot.supervisorName).toBeTruthy();

      const signedItem = snapshot.items.find((candidate: any) => candidate.id === item.id);
      expect(signedItem).toBeTruthy();
      const saleId = crypto.randomUUID();
      const sale = {
        id: saleId, number: `POS-${saleId.toUpperCase()}`, created: new Date().toISOString(),
        cashMinor: Number(signedItem.priceMinor), upiMinor: 0, discountPercent: 0, discountReason: '',
        customerId: null, shiftId: crypto.randomUUID(), policy: snapshot.policy,
        lines: [{ itemId: signedItem.id, quantityMilli: 1000, quote: signedItem.quote, overrideReason: 'Supervisor-approved stock override' }],
        refunds: []
      };
      const synced = await request.post('/api/pos/register/sales', { headers: registerHeaders, data: sale });
      expect(synced.ok(), await synced.text()).toBeTruthy();
      saleCommitted = true;

      // Restore the fixture's stock without deleting retained audit evidence.
      const restoredResponse = await request.post(`/api/pos/branches/${branch.id}/stock/${encodeURIComponent(item.id)}`, {
        headers, data: { quantityMilli: 1000, kind: 'delivery', reason: 'Restore supervisor automation fixture stock' }
      });
      expect(restoredResponse.ok(), await restoredResponse.text()).toBeTruthy();
      stockRestored = true;
      expect(Number((await restoredResponse.json()).quantity)).toBe(baselineStock);

      const afterResponse = await request.get(`/api/pos/branches/${branch.id}/admin`, { headers });
      expect(afterResponse.ok(), await afterResponse.text()).toBeTruthy();
      const after = await afterResponse.json();
      const movement = after.movements.find((entry: any) => entry.saleId === saleId && entry.kind === 'sale');
      expect(movement).toEqual(expect.objectContaining({ needsReview: true }));
      expect(movement.approvedBy).toBeTruthy();
    } finally {
      if (saleCommitted && !stockRestored) {
        await request.post(`/api/pos/branches/${branch.id}/stock/${encodeURIComponent(itemId!)}`, {
          headers, data: { quantityMilli: 1000, kind: 'delivery', reason: 'Restore interrupted supervisor automation fixture stock' }
        }).catch(() => undefined);
      }
      if (registerId) await request.patch(`/api/pos/branches/${branch.id}/registers/${registerId}/revoke`, { headers, data: {} });
    }
  });
});
