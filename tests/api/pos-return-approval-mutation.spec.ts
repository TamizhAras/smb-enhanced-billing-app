import { expect, test } from '@playwright/test';
import { authHeaders, branchesFor, login } from '../fixtures/api';

test.describe('POS return review approval', () => {
  test('approves a cross-branch cash return once and reconciles credit, refund, and stock', async ({ request }) => {
    test.skip(!process.env.E2E_MUTATIONS, 'Opt-in mutation test; set E2E_MUTATIONS=1 explicitly.');
    const session = await login(request);
    const headers = authHeaders(session);
    const branches = await branchesFor(request, session);
    expect(branches.length).toBeGreaterThanOrEqual(2);
    const sourceBranch = branches[0];
    const targetBranch = branches[1];
    let sourceRegisterId: string | undefined;
    let targetRegisterId: string | undefined;
    let itemId: string | undefined;
    let sourceBaseline = 0;
    let targetBaseline = 0;
    let sourceChanged = false;
    let targetChanged = false;
    let originalPolicy: any;
    try {
      const sourceAdmin = await request.get(`/api/pos/branches/${sourceBranch.id}/admin`, { headers });
      expect(sourceAdmin.ok(), await sourceAdmin.text()).toBeTruthy();
      const sourceData = await sourceAdmin.json();
      const item = sourceData.items.find((candidate: any) => !String(candidate.id).startsWith('inventory:') && candidate.kind !== 'service' && Number(candidate.stock) > 0 && Number(candidate.priceMinor) > 0);
      expect(item).toBeTruthy();
      itemId = item.id;
      sourceBaseline = Number(item.stock);

      const targetAdmin = await request.get(`/api/pos/branches/${targetBranch.id}/admin`, { headers });
      expect(targetAdmin.ok(), await targetAdmin.text()).toBeTruthy();
      const targetData = await targetAdmin.json();
      originalPolicy = targetData.settings;
      targetBaseline = Number(targetData.items.find((candidate: any) => candidate.id === itemId)?.stock || 0);
      const policy = {
        discountLimit: Number(targetData.settings.discountLimit || 0),
        partialPayments: Boolean(targetData.settings.partialPayments),
        upiId: targetData.settings.upiId || '',
        crossBranchReturns: true
      };
      expect((await request.put(`/api/pos/branches/${targetBranch.id}/settings`, { headers, data: policy })).ok()).toBeTruthy();

      const sourcePair = await request.post(`/api/pos/branches/${sourceBranch.id}/registers`, { headers, data: { name: `Return approval source ${Date.now()}` } });
      expect(sourcePair.status(), await sourcePair.text()).toBe(201);
      const sourceRegister = await sourcePair.json();
      sourceRegisterId = sourceRegister.id;
      const sourceHeaders = { Authorization: `Bearer ${sourceRegister.token}` };
      const snapshotResponse = await request.get('/api/pos/register/snapshot', { headers: sourceHeaders });
      expect(snapshotResponse.ok(), await snapshotResponse.text()).toBeTruthy();
      const snapshot = await snapshotResponse.json();
      const signedItem = snapshot.items.find((candidate: any) => candidate.id === itemId);
      expect(signedItem).toBeTruthy();
      const saleId = crypto.randomUUID();
      const sale = {
        id: saleId, number: `POS-${saleId.toUpperCase()}`, created: new Date().toISOString(),
        cashMinor: Number(signedItem.priceMinor), upiMinor: 0, discountPercent: 0, discountReason: '',
        customerId: null, shiftId: crypto.randomUUID(), policy: snapshot.policy,
        lines: [{ itemId, quantityMilli: 1000, quote: signedItem.quote, overrideReason: '' }], refunds: []
      };
      const synced = await request.post('/api/pos/register/sales', { headers: sourceHeaders, data: sale });
      expect(synced.ok(), await synced.text()).toBeTruthy();
      sourceChanged = true;

      const targetPair = await request.post(`/api/pos/branches/${targetBranch.id}/registers`, { headers, data: { name: `Return approval target ${Date.now()}` } });
      expect(targetPair.status(), await targetPair.text()).toBe(201);
      const targetRegister = await targetPair.json();
      targetRegisterId = targetRegister.id;
      const targetHeaders = { Authorization: `Bearer ${targetRegister.token}` };
      const requestId = crypto.randomUUID();
      const queued = await request.post('/api/pos/register/return-requests', {
        headers: targetHeaders,
        data: { id: requestId, receiptNumber: sale.number, reason: 'Cross-branch approval fixture' }
      });
      expect(queued.ok(), await queued.text()).toBeTruthy();

      const unverifiedUpi = await request.post(`/api/pos/branches/${targetBranch.id}/returns/${requestId}/approve`, {
        headers,
        data: { itemId, quantityMilli: 1000, sellable: true, refundMethod: 'upi', reason: 'Unverified UPI attempt' }
      });
      expect(unverifiedUpi.status(), await unverifiedUpi.text()).toBe(400);

      const approved = await request.post(`/api/pos/branches/${targetBranch.id}/returns/${requestId}/approve`, {
        headers,
        data: { itemId, quantityMilli: 1000, sellable: true, refundMethod: 'cash', reason: 'Approved cross-branch cash return' }
      });
      expect(approved.ok(), await approved.text()).toBeTruthy();
      const approval = await approved.json();
      expect(approval.state).toBe('cash_refunded');
      targetChanged = true;

      const duplicate = await request.post(`/api/pos/branches/${targetBranch.id}/returns/${requestId}/approve`, {
        headers,
        data: { itemId, quantityMilli: 1000, sellable: true, refundMethod: 'cash', reason: 'Duplicate approval attempt' }
      });
      expect(duplicate.status(), await duplicate.text()).toBe(409);

      const after = await request.get(`/api/pos/branches/${targetBranch.id}/admin`, { headers });
      expect(after.ok(), await after.text()).toBeTruthy();
      const afterData = await after.json();
      const reviewed = afterData.returns.find((entry: any) => entry.id === requestId);
      expect(reviewed?.state).toBe('cash_refunded');
      expect(reviewed?.refundMethod).toBe('cash');
      expect(reviewed?.payload?.quantityMilli).toBe(1000);
      expect(Number(afterData.items.find((candidate: any) => candidate.id === itemId)?.stock)).toBe(targetBaseline + 1);

      const summary = await request.get(`/api/analytics/pos-summary/${session.user.tenantId}?branchId=${encodeURIComponent(targetBranch.id)}`, { headers });
      expect(summary.ok(), await summary.text()).toBeTruthy();
      const summaryData = await summary.json();
      expect(Number(summaryData.totals?.posRefundTotal || 0)).toBeGreaterThan(0);
    } finally {
      if (sourceChanged && itemId) {
        await request.post(`/api/pos/branches/${sourceBranch.id}/stock/${encodeURIComponent(itemId)}`, {
          headers, data: { quantityMilli: sourceBaseline * 1000, kind: 'count', reason: 'Restore source stock after return approval fixture' }
        }).catch(() => undefined);
      }
      if (targetChanged && itemId) {
        await request.post(`/api/pos/branches/${targetBranch.id}/stock/${encodeURIComponent(itemId)}`, {
          headers, data: { quantityMilli: targetBaseline * 1000, kind: 'count', reason: 'Restore target stock after return approval fixture' }
        }).catch(() => undefined);
      }
      if (originalPolicy) {
        await request.put(`/api/pos/branches/${targetBranch.id}/settings`, {
          headers,
          data: {
            discountLimit: Number(originalPolicy.discountLimit || 0),
            partialPayments: Boolean(originalPolicy.partialPayments),
            upiId: originalPolicy.upiId || '',
            crossBranchReturns: Boolean(originalPolicy.crossBranchReturns)
          }
        }).catch(() => undefined);
      }
      if (targetRegisterId) await request.patch(`/api/pos/branches/${targetBranch.id}/registers/${targetRegisterId}/revoke`, { headers, data: {} }).catch(() => undefined);
      if (sourceRegisterId) await request.patch(`/api/pos/branches/${sourceBranch.id}/registers/${sourceRegisterId}/revoke`, { headers, data: {} }).catch(() => undefined);
    }
  });
});
