import { expect, test } from '@playwright/test';
import { authHeaders, branchesFor, login } from '../fixtures/api';

test.describe('POS branch transfer workflow', () => {
  test('dispatches, receives a discrepancy, resolves it, and preserves idempotency', async ({ request }) => {
    test.skip(!process.env.E2E_MUTATIONS, 'Opt-in mutation test; set E2E_MUTATIONS=1 explicitly.');
    const session = await login(request);
    const headers = authHeaders(session);
    const branches = await branchesFor(request, session);
    expect(branches.length).toBeGreaterThanOrEqual(2);
    const sourceBranch = branches[0];
    const targetBranch = branches[1];
    let itemId: string | undefined;
    let sourceBaseline = 0;
    let targetBaseline = 0;
    let sourcePrepared = false;
    let targetReceived = false;
    try {
      const sourceAdmin = await request.get(`/api/pos/branches/${sourceBranch.id}/admin`, { headers });
      expect(sourceAdmin.ok(), await sourceAdmin.text()).toBeTruthy();
      const sourceData = await sourceAdmin.json();
      const item = sourceData.items.find((candidate: any) => !String(candidate.id).startsWith('inventory:') && candidate.kind !== 'service' && Number(candidate.priceMinor) > 0);
      expect(item).toBeTruthy();
      itemId = item.id;
      sourceBaseline = Number(item.stock || 0);

      const targetAdmin = await request.get(`/api/pos/branches/${targetBranch.id}/admin`, { headers });
      expect(targetAdmin.ok(), await targetAdmin.text()).toBeTruthy();
      const targetData = await targetAdmin.json();
      targetBaseline = Number(targetData.items.find((candidate: any) => candidate.id === itemId)?.stock || 0);

      const prepared = await request.post(`/api/pos/branches/${sourceBranch.id}/stock/${encodeURIComponent(itemId)}`, {
        headers, data: { quantityMilli: 4000, kind: 'delivery', reason: 'Prepare transfer fixture' }
      });
      expect(prepared.ok(), await prepared.text()).toBeTruthy();
      sourcePrepared = true;
      const transferId = crypto.randomUUID();
      const dispatchBody = { id: transferId, targetBranchId: targetBranch.id, itemId, quantityMilli: 4000, reason: 'Move four units to receiving branch' };
      const dispatched = await request.post(`/api/pos/branches/${sourceBranch.id}/transfers`, { headers, data: dispatchBody });
      expect(dispatched.status(), await dispatched.text()).toBe(201);
      expect((await dispatched.json()).state).toBe('dispatched');

      const retryDispatch = await request.post(`/api/pos/branches/${sourceBranch.id}/transfers`, { headers, data: dispatchBody });
      expect(retryDispatch.ok(), await retryDispatch.text()).toBeTruthy();
      expect((await retryDispatch.json()).duplicate).toBeTruthy();

      const alteredDispatch = await request.post(`/api/pos/branches/${sourceBranch.id}/transfers`, {
        headers, data: { ...dispatchBody, quantityMilli: 3000 }
      });
      expect(alteredDispatch.status(), await alteredDispatch.text()).toBe(409);

      const receivedBody = { receivedQuantityMilli: 3000, reason: 'One unit damaged in transit' };
      const received = await request.post(`/api/pos/branches/${targetBranch.id}/transfers/${transferId}/receive`, { headers, data: receivedBody });
      expect(received.ok(), await received.text()).toBeTruthy();
      expect((await received.json()).state).toBe('disputed');
      targetReceived = true;

      const retryReceive = await request.post(`/api/pos/branches/${targetBranch.id}/transfers/${transferId}/receive`, { headers, data: receivedBody });
      expect(retryReceive.ok(), await retryReceive.text()).toBeTruthy();
      expect((await retryReceive.json()).duplicate).toBeTruthy();
      const alteredReceive = await request.post(`/api/pos/branches/${targetBranch.id}/transfers/${transferId}/receive`, { headers, data: { receivedQuantityMilli: 2000, reason: 'Different receipt' } });
      expect(alteredReceive.status(), await alteredReceive.text()).toBe(409);

      const resolved = await request.post(`/api/pos/branches/${targetBranch.id}/transfers/${transferId}/resolve`, {
        headers, data: { resolution: 'shortage_accepted', reason: 'Damaged unit written off after inspection' }
      });
      expect(resolved.ok(), await resolved.text()).toBeTruthy();
      expect((await resolved.json()).state).toBe('resolved');

      const admin = await request.get(`/api/pos/branches/${targetBranch.id}/admin`, { headers });
      expect(admin.ok(), await admin.text()).toBeTruthy();
      const transfer = (await admin.json()).transfers.find((entry: any) => entry.id === transferId);
      expect(transfer).toEqual(expect.objectContaining({ state: 'resolved', quantityMilli: '4000', receivedQuantityMilli: '3000', resolution: 'shortage_accepted' }));
    } finally {
      if (sourcePrepared && itemId) {
        await request.post(`/api/pos/branches/${sourceBranch.id}/stock/${encodeURIComponent(itemId)}`, {
          headers, data: { quantityMilli: sourceBaseline * 1000, kind: 'count', reason: 'Restore source stock after transfer fixture' }
        }).catch(() => undefined);
      }
      if (targetReceived && itemId) {
        await request.post(`/api/pos/branches/${targetBranch.id}/stock/${encodeURIComponent(itemId)}`, {
          headers, data: { quantityMilli: targetBaseline * 1000, kind: 'count', reason: 'Restore target stock after transfer fixture' }
        }).catch(() => undefined);
      }
    }
  });
});
