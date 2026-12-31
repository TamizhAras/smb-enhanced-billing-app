import { expect, test } from '@playwright/test';
import { authHeaders, branchesFor, login } from '../fixtures/api';

test.describe('POS receipt-backed return reconciliation', () => {
  test('records a fully cash-paid sale and sellable return exactly once', async ({ request }) => {
    test.skip(!process.env.E2E_MUTATIONS, 'Opt-in mutation test; set E2E_MUTATIONS=1 explicitly.');

    const session = await login(request);
    const headers = authHeaders(session);
    const branch = (await branchesFor(request, session))[0];
    let registerId: string | undefined;
    try {
      const beforeResponse = await request.get(`/api/pos/branches/${branch.id}/admin`, { headers });
      expect(beforeResponse.ok(), await beforeResponse.text()).toBeTruthy();
      const before = await beforeResponse.json();
      const item = before.items.find((candidate: any) => candidate.kind !== 'service' && Number(candidate.stock) > 0 && Number(candidate.priceMinor) > 0);
      expect(item, 'a stocked sellable POS item is required').toBeTruthy();
      const baselineStock = Number(item.stock);

      const paired = await request.post(`/api/pos/branches/${branch.id}/registers`, {
        headers, data: { name: `Return reconciliation ${Date.now()}` }
      });
      expect(paired.status(), await paired.text()).toBe(201);
      const register = await paired.json();
      registerId = register.id;
      const registerHeaders = { Authorization: `Bearer ${register.token}` };
      const snapshotResponse = await request.get('/api/pos/register/snapshot', { headers: registerHeaders });
      expect(snapshotResponse.ok(), await snapshotResponse.text()).toBeTruthy();
      const snapshot = await snapshotResponse.json();
      const signedItem = snapshot.items.find((candidate: any) => candidate.id === item.id);
      expect(signedItem).toBeTruthy();

      const saleId = crypto.randomUUID();
      const returnId = crypto.randomUUID();
      const sale = {
        id: saleId,
        number: `POS-${saleId.toUpperCase()}`,
        created: new Date().toISOString(),
        cashMinor: Number(signedItem.priceMinor),
        upiMinor: 0,
        discountPercent: 0,
        discountReason: '',
        customerId: null,
        shiftId: crypto.randomUUID(),
        policy: snapshot.policy,
        lines: [{ itemId: signedItem.id, quantityMilli: 1000, quote: signedItem.quote, overrideReason: '' }],
        refunds: [{
          id: returnId,
          shiftId: crypto.randomUUID(),
          itemId: signedItem.id,
          quantityMilli: 1000,
          cashMinor: Number(signedItem.priceMinor),
          sellable: true,
          reason: 'Customer returned the item',
          created: new Date().toISOString()
        }]
      };

      const synced = await request.post('/api/pos/register/sales', { headers: registerHeaders, data: sale });
      expect(synced.ok(), await synced.text()).toBeTruthy();
      expect(await synced.json()).toEqual({ id: saleId, duplicate: false });

      const replay = await request.post('/api/pos/register/sales', { headers: registerHeaders, data: sale });
      expect(replay.ok(), await replay.text()).toBeTruthy();
      expect(await replay.json()).toEqual({ id: saleId, duplicate: true });

      // A retry that changes the refund identity must not create a second
      // refund against the already-committed receipt.
      const alteredReturn = await request.post('/api/pos/register/sales', {
        headers: registerHeaders,
        data: { ...sale, refunds: [{ ...sale.refunds[0], id: crypto.randomUUID() }] }
      });
      expect(alteredReturn.status()).toBe(409);

      const afterResponse = await request.get(`/api/pos/branches/${branch.id}/admin`, { headers });
      expect(afterResponse.ok(), await afterResponse.text()).toBeTruthy();
      const after = await afterResponse.json();
      const afterItem = after.items.find((candidate: any) => candidate.id === item.id);
      expect(Number(afterItem.stock)).toBe(baselineStock);
      expect(after.returns.some((entry: any) => entry.id === returnId && entry.state === 'cash_refunded')).toBeTruthy();
      expect(after.movements.some((entry: any) => entry.saleId === saleId && entry.kind === 'sale' && Number(entry.change) === -1)).toBeTruthy();
      expect(after.movements.some((entry: any) => entry.saleId === saleId && entry.kind === 'return' && Number(entry.change) === 1)).toBeTruthy();

      const analyticsResponse = await request.get(`/api/analytics/pos-summary/${session.user.tenantId}?branchId=${encodeURIComponent(branch.id)}`, { headers });
      expect(analyticsResponse.ok(), await analyticsResponse.text()).toBeTruthy();
      const analytics = await analyticsResponse.json();
      expect(analytics.totals.posReturnCount).toBeGreaterThanOrEqual(1);
      expect(analytics.totals.posRefundTotal).toBeGreaterThanOrEqual(Number(signedItem.priceMinor) / 100);
      expect(analytics.totals.reconciliation.stockReviewCount).toBeGreaterThanOrEqual(0);
    } finally {
      if (registerId) await request.patch(`/api/pos/branches/${branch.id}/registers/${registerId}/revoke`, { headers, data: {} });
    }
  });

  test('records a partial sellable return with the original line economics', async ({ request }) => {
    test.skip(!process.env.E2E_MUTATIONS, 'Opt-in mutation test; set E2E_MUTATIONS=1 explicitly.');
    const session = await login(request);
    const headers = authHeaders(session);
    const branch = (await branchesFor(request, session))[0];
    let registerId: string | undefined;
    let itemId: string | undefined;
    let saleCommitted = false;
    let stockRestored = false;
    try {
      const beforeResponse = await request.get(`/api/pos/branches/${branch.id}/admin`, { headers });
      expect(beforeResponse.ok(), await beforeResponse.text()).toBeTruthy();
      const before = await beforeResponse.json();
      const item = before.items.find((candidate: any) => candidate.kind !== 'service' && candidate.kind !== 'measured' && Number(candidate.stock) >= 2 && Number(candidate.priceMinor) > 0);
      expect(item, 'at least two units of a countable item are required for partial-return coverage').toBeTruthy();
      itemId = item.id;
      const baselineStock = Number(item.stock);

      const paired = await request.post(`/api/pos/branches/${branch.id}/registers`, { headers, data: { name: `Partial return ${Date.now()}` } });
      expect(paired.status(), await paired.text()).toBe(201);
      const register = await paired.json();
      registerId = register.id;
      const registerHeaders = { Authorization: `Bearer ${register.token}` };
      const snapshotResponse = await request.get('/api/pos/register/snapshot', { headers: registerHeaders });
      expect(snapshotResponse.ok(), await snapshotResponse.text()).toBeTruthy();
      const snapshot = await snapshotResponse.json();
      const signedItem = snapshot.items.find((candidate: any) => candidate.id === item.id);
      expect(signedItem).toBeTruthy();
      const unitMinor = Number(signedItem.priceMinor);
      const saleId = crypto.randomUUID();
      const returnId = crypto.randomUUID();
      const sale = {
        id: saleId, number: `POS-${saleId.toUpperCase()}`, created: new Date().toISOString(),
        cashMinor: unitMinor * 2, upiMinor: 0, discountPercent: 0, discountReason: '', customerId: null,
        shiftId: crypto.randomUUID(), policy: snapshot.policy,
        lines: [{ itemId: signedItem.id, quantityMilli: 2000, quote: signedItem.quote, overrideReason: '' }],
        refunds: [{ id: returnId, shiftId: crypto.randomUUID(), itemId: signedItem.id, quantityMilli: 1000,
          cashMinor: unitMinor, sellable: true, reason: 'One unit returned from a two-unit sale', created: new Date().toISOString() }]
      };
      const synced = await request.post('/api/pos/register/sales', { headers: registerHeaders, data: sale });
      expect(synced.ok(), await synced.text()).toBeTruthy();
      saleCommitted = true;
      const replay = await request.post('/api/pos/register/sales', { headers: registerHeaders, data: sale });
      expect(replay.ok(), await replay.text()).toBeTruthy();
      expect(await replay.json()).toEqual({ id: saleId, duplicate: true });

      const afterResponse = await request.get(`/api/pos/branches/${branch.id}/admin`, { headers });
      expect(afterResponse.ok(), await afterResponse.text()).toBeTruthy();
      const after = await afterResponse.json();
      const afterItem = after.items.find((candidate: any) => candidate.id === item.id);
      expect(Number(afterItem.stock)).toBe(baselineStock - 1);
      expect(after.returns.some((entry: any) => entry.id === returnId && entry.state === 'cash_refunded')).toBeTruthy();
    } finally {
      if (saleCommitted && !stockRestored && itemId) {
        await request.post(`/api/pos/branches/${branch.id}/stock/${encodeURIComponent(itemId)}`, {
          headers, data: { quantityMilli: 1000, kind: 'delivery', reason: 'Restore partial return fixture stock' }
        }).then(() => { stockRestored = true; }).catch(() => undefined);
      }
      if (registerId) await request.patch(`/api/pos/branches/${branch.id}/registers/${registerId}/revoke`, { headers, data: {} });
    }
  });

  test('rejects a return quantity greater than the purchased quantity without committing the sale', async ({ request }) => {
    test.skip(!process.env.E2E_MUTATIONS, 'Opt-in mutation test; set E2E_MUTATIONS=1 explicitly.');
    const session = await login(request);
    const headers = authHeaders(session);
    const branch = (await branchesFor(request, session))[0];
    let registerId: string | undefined;
    try {
      const admin = await request.get(`/api/pos/branches/${branch.id}/admin`, { headers });
      expect(admin.ok(), await admin.text()).toBeTruthy();
      const item = (await admin.json()).items.find((candidate: any) => candidate.kind !== 'service' && Number(candidate.stock) > 0 && Number(candidate.priceMinor) > 0);
      expect(item).toBeTruthy();

      const paired = await request.post(`/api/pos/branches/${branch.id}/registers`, {
        headers, data: { name: `Return overage ${Date.now()}` }
      });
      expect(paired.status(), await paired.text()).toBe(201);
      const register = await paired.json();
      registerId = register.id;
      const registerHeaders = { Authorization: `Bearer ${register.token}` };
      const snapshotResponse = await request.get('/api/pos/register/snapshot', { headers: registerHeaders });
      expect(snapshotResponse.ok(), await snapshotResponse.text()).toBeTruthy();
      const snapshot = await snapshotResponse.json();
      const signedItem = snapshot.items.find((candidate: any) => candidate.id === item.id);
      expect(signedItem).toBeTruthy();
      const saleId = crypto.randomUUID();
      const sale = {
        id: saleId, number: `POS-${saleId.toUpperCase()}`, created: new Date().toISOString(),
        cashMinor: Number(signedItem.priceMinor), upiMinor: 0, discountPercent: 0, discountReason: '',
        customerId: null, shiftId: crypto.randomUUID(), policy: snapshot.policy,
        lines: [{ itemId: signedItem.id, quantityMilli: 1000, quote: signedItem.quote, overrideReason: '' }],
        refunds: [{ id: crypto.randomUUID(), shiftId: crypto.randomUUID(), itemId: signedItem.id,
          quantityMilli: 2000, cashMinor: Number(signedItem.priceMinor) * 2, sellable: true,
          reason: 'Over-quantity validation', created: new Date().toISOString() }]
      };
      const rejected = await request.post('/api/pos/register/sales', { headers: registerHeaders, data: sale });
      expect(rejected.status(), await rejected.text()).toBe(400);

      const after = await request.get(`/api/pos/branches/${branch.id}/admin`, { headers });
      expect(after.ok(), await after.text()).toBeTruthy();
      const data = await after.json();
      expect(data.returns.some((entry: any) => entry.payload?.id === sale.refunds[0].id)).toBeFalsy();
      expect(data.movements.some((entry: any) => entry.saleId === saleId)).toBeFalsy();
    } finally {
      if (registerId) await request.patch(`/api/pos/branches/${branch.id}/registers/${registerId}/revoke`, { headers, data: {} });
    }
  });
});
