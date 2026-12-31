import { expect, test } from '@playwright/test';
import { authHeaders, branchesFor, login } from '../fixtures/api';

test.describe('POS cross-branch return policy', () => {
  test('enforces the owner-controlled cross-branch return policy', async ({ request }) => {
    test.skip(!process.env.E2E_MUTATIONS, 'Opt-in mutation test; set E2E_MUTATIONS=1 explicitly.');
    const session = await login(request);
    const headers = authHeaders(session);
    const branches = await branchesFor(request, session);
    expect(branches.length).toBeGreaterThanOrEqual(2);
    const sourceBranch = branches[0];
    const returnBranch = branches[1];
    let sourceRegisterId: string | undefined;
    let returnRegisterId: string | undefined;
    let itemId: string | undefined;
    let saleCommitted = false;
    let stockRestored = false;
    let originalPolicy: any;
    try {
      const sourceAdmin = await request.get(`/api/pos/branches/${sourceBranch.id}/admin`, { headers });
      expect(sourceAdmin.ok(), await sourceAdmin.text()).toBeTruthy();
      const sourceData = await sourceAdmin.json();
      const item = sourceData.items.find((candidate: any) => candidate.kind !== 'service' && Number(candidate.stock) > 0 && Number(candidate.priceMinor) > 0);
      expect(item).toBeTruthy();
      itemId = item.id;

      const targetAdmin = await request.get(`/api/pos/branches/${returnBranch.id}/admin`, { headers });
      expect(targetAdmin.ok(), await targetAdmin.text()).toBeTruthy();
      const targetData = await targetAdmin.json();
      originalPolicy = targetData.settings;
      const setPolicy = (crossBranchReturns: boolean) => request.put(`/api/pos/branches/${returnBranch.id}/settings`, {
        headers,
        data: {
          discountLimit: Number(targetData.settings.discountLimit || 0),
          partialPayments: Boolean(targetData.settings.partialPayments),
          upiId: targetData.settings.upiId || '',
          crossBranchReturns
        }
      });
      expect((await setPolicy(false)).ok()).toBeTruthy();

      const sourcePair = await request.post(`/api/pos/branches/${sourceBranch.id}/registers`, { headers, data: { name: `Cross branch source ${Date.now()}` } });
      expect(sourcePair.status(), await sourcePair.text()).toBe(201);
      const sourceRegister = await sourcePair.json();
      sourceRegisterId = sourceRegister.id;
      const sourceHeaders = { Authorization: `Bearer ${sourceRegister.token}` };
      const sourceSnapshotResponse = await request.get('/api/pos/register/snapshot', { headers: sourceHeaders });
      expect(sourceSnapshotResponse.ok(), await sourceSnapshotResponse.text()).toBeTruthy();
      const sourceSnapshot = await sourceSnapshotResponse.json();
      const signedItem = sourceSnapshot.items.find((candidate: any) => candidate.id === item.id);
      expect(signedItem).toBeTruthy();
      const saleId = crypto.randomUUID();
      const sale = {
        id: saleId, number: `POS-${saleId.toUpperCase()}`, created: new Date().toISOString(),
        cashMinor: Number(signedItem.priceMinor), upiMinor: 0, discountPercent: 0, discountReason: '',
        customerId: null, shiftId: crypto.randomUUID(), policy: sourceSnapshot.policy,
        lines: [{ itemId: signedItem.id, quantityMilli: 1000, quote: signedItem.quote, overrideReason: '' }], refunds: []
      };
      const synced = await request.post('/api/pos/register/sales', { headers: sourceHeaders, data: sale });
      expect(synced.ok(), await synced.text()).toBeTruthy();
      saleCommitted = true;

      const targetPair = await request.post(`/api/pos/branches/${returnBranch.id}/registers`, { headers, data: { name: `Cross branch return ${Date.now()}` } });
      expect(targetPair.status(), await targetPair.text()).toBe(201);
      const targetRegister = await targetPair.json();
      returnRegisterId = targetRegister.id;
      const targetHeaders = { Authorization: `Bearer ${targetRegister.token}` };
      const requestBody = { id: crypto.randomUUID(), receiptNumber: sale.number, reason: 'Return at another branch' };
      const disabled = await request.post('/api/pos/register/return-requests', { headers: targetHeaders, data: requestBody });
      expect(disabled.status(), await disabled.text()).toBe(403);

      expect((await setPolicy(true)).ok()).toBeTruthy();
      const enabled = await request.post('/api/pos/register/return-requests', {
        headers: targetHeaders,
        data: { ...requestBody, id: crypto.randomUUID() }
      });
      expect(enabled.ok(), await enabled.text()).toBeTruthy();
      const after = await request.get(`/api/pos/branches/${returnBranch.id}/admin`, { headers });
      expect(after.ok(), await after.text()).toBeTruthy();
      expect((await after.json()).returns.some((entry: any) => entry.state === 'review' && entry.payload?.receiptNumber === sale.number)).toBeTruthy();
    } finally {
      if (saleCommitted && !stockRestored && itemId) {
        await request.post(`/api/pos/branches/${sourceBranch.id}/stock/${encodeURIComponent(itemId)}`, {
          headers, data: { quantityMilli: 1000, kind: 'delivery', reason: 'Restore cross-branch return fixture stock' }
        }).then(() => { stockRestored = true; }).catch(() => undefined);
      }
      if (originalPolicy) {
        await request.put(`/api/pos/branches/${returnBranch.id}/settings`, {
          headers,
          data: {
            discountLimit: Number(originalPolicy.discountLimit || 0),
            partialPayments: Boolean(originalPolicy.partialPayments),
            upiId: originalPolicy.upiId || '',
            crossBranchReturns: Boolean(originalPolicy.crossBranchReturns)
          }
        }).catch(() => undefined);
      }
      if (returnRegisterId) await request.patch(`/api/pos/branches/${returnBranch.id}/registers/${returnRegisterId}/revoke`, { headers, data: {} });
      if (sourceRegisterId) await request.patch(`/api/pos/branches/${sourceBranch.id}/registers/${sourceRegisterId}/revoke`, { headers, data: {} });
    }
  });
});
