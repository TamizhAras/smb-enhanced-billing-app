import { expect, test } from '@playwright/test';
import { authHeaders, branchesFor, login, uniqueRunName } from '../fixtures/api';

test.describe('POS registered-customer partial payment contracts', () => {
  test('accepts a partial cash payment only for a registered customer', async ({ request }) => {
    test.skip(!process.env.E2E_MUTATIONS, 'Opt-in mutation test; set E2E_MUTATIONS=1 explicitly.');
    const owner = await login(request);
    const headers = authHeaders(owner);
    const branch = (await branchesFor(request, owner))[0];
    let registerId: string | undefined;
    let itemId: string | undefined;
    let saleCommitted = false;
    let stockRestored = false;
    let customerId: string | undefined;
    let createdCustomer = false;
    const beforeSettingsResponse = await request.get(`/api/pos/branches/${branch.id}/admin`, { headers });
    expect(beforeSettingsResponse.ok(), await beforeSettingsResponse.text()).toBeTruthy();
    const beforeSettings = (await beforeSettingsResponse.json()).settings;
    try {
      const customersResponse = await request.get('/api/customers', { headers });
      expect(customersResponse.ok(), await customersResponse.text()).toBeTruthy();
      const existingCustomer = (await customersResponse.json()).data.find((candidate: any) =>
        candidate.type === 'registered' && candidate.status !== 'inactive' && (!candidate.branchId || candidate.branchId === branch.id));
      if (existingCustomer) {
        customerId = existingCustomer.id;
      } else {
        const customerResponse = await request.post('/api/customers', {
          headers,
          data: { name: uniqueRunName('POS partial customer'), email: `pos-partial-${Date.now()}@example.invalid`, type: 'registered', branchId: branch.id }
        });
        expect(customerResponse.status(), await customerResponse.text()).toBe(201);
        customerId = (await customerResponse.json()).data.id;
        createdCustomer = true;
      }

      const updatedSettings = await request.put(`/api/pos/branches/${branch.id}/settings`, {
        headers,
        data: { discountLimit: Number(beforeSettings.discountLimit), partialPayments: true, upiId: beforeSettings.upiId || '' }
      });
      expect(updatedSettings.ok(), await updatedSettings.text()).toBeTruthy();

      const adminBeforeResponse = await request.get(`/api/pos/branches/${branch.id}/admin`, { headers });
      const adminBefore = await adminBeforeResponse.json();
      const item = adminBefore.items.find((candidate: any) => candidate.kind !== 'service' && candidate.kind !== 'measured' && Number(candidate.stock) > 0 && Number(candidate.priceMinor) > 1);
      expect(item, 'a stocked countable item is required for partial-payment coverage').toBeTruthy();
      itemId = item.id;
      const baselineStock = Number(item.stock);

      const paired = await request.post(`/api/pos/branches/${branch.id}/registers`, {
        headers, data: { name: `Partial payment ${Date.now()}` }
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
      const totalMinor = Number(signedItem.priceMinor);
      const paidMinor = Math.floor(totalMinor / 2);
      const saleId = crypto.randomUUID();
      const sale = {
        id: saleId, number: `POS-${saleId.toUpperCase()}`, created: new Date().toISOString(),
        cashMinor: paidMinor, upiMinor: 0, discountPercent: 0, discountReason: '', customerId,
        shiftId: crypto.randomUUID(), policy: snapshot.policy,
        lines: [{ itemId: signedItem.id, quantityMilli: 1000, quote: signedItem.quote, overrideReason: '' }],
        refunds: []
      };
      const synced = await request.post('/api/pos/register/sales', { headers: registerHeaders, data: sale });
      expect(synced.ok(), await synced.text()).toBeTruthy();
      saleCommitted = true;

      const invoiceResponse = await request.get(`/api/invoices/${saleId}`, { headers });
      expect(invoiceResponse.ok(), await invoiceResponse.text()).toBeTruthy();
      const invoice = (await invoiceResponse.json()).data;
      expect(invoice.status).toBe('partial');
      expect(Number(invoice.paidAmount)).toBe(paidMinor / 100);
      expect(Number(invoice.outstandingAmount)).toBe((totalMinor - paidMinor) / 100);

      const restoredResponse = await request.post(`/api/pos/branches/${branch.id}/stock/${encodeURIComponent(item.id)}`, {
        headers, data: { quantityMilli: 1000, kind: 'delivery', reason: 'Restore POS partial-payment fixture stock' }
      });
      expect(restoredResponse.ok(), await restoredResponse.text()).toBeTruthy();
      stockRestored = true;
      expect(Number((await restoredResponse.json()).quantity)).toBe(baselineStock);
    } finally {
      if (saleCommitted && !stockRestored && itemId) {
        await request.post(`/api/pos/branches/${branch.id}/stock/${encodeURIComponent(itemId)}`, {
          headers, data: { quantityMilli: 1000, kind: 'delivery', reason: 'Restore interrupted POS partial-payment fixture stock' }
        }).catch(() => undefined);
      }
      if (registerId) await request.patch(`/api/pos/branches/${branch.id}/registers/${registerId}/revoke`, { headers, data: {} });
      await request.put(`/api/pos/branches/${branch.id}/settings`, {
        headers,
        data: { discountLimit: Number(beforeSettings.discountLimit), partialPayments: Boolean(beforeSettings.partialPayments), upiId: beforeSettings.upiId || '' }
      }).catch(() => undefined);
      // The POS invoice is intentionally retained as audit evidence; a newly created customer is also retained only when required.
      void createdCustomer;
    }
  });

  test('records split cash and UPI payments in the invoice and reporting feed', async ({ request }) => {
    test.skip(!process.env.E2E_MUTATIONS, 'Opt-in mutation test; set E2E_MUTATIONS=1 explicitly.');
    const session = await login(request);
    const headers = authHeaders(session);
    const branch = (await branchesFor(request, session))[0];
    let registerId: string | undefined;
    let itemId: string | undefined;
    let saleCommitted = false;
    let stockRestored = false;
    try {
      const adminBefore = await request.get(`/api/pos/branches/${branch.id}/admin`, { headers });
      expect(adminBefore.ok(), await adminBefore.text()).toBeTruthy();
      const item = (await adminBefore.json()).items.find((candidate: any) => candidate.kind !== 'service' && candidate.kind !== 'measured' && Number(candidate.stock) > 0 && Number(candidate.priceMinor) >= 4);
      expect(item, 'a stocked countable item is required for split-payment coverage').toBeTruthy();
      itemId = item.id;
      const baselineStock = Number(item.stock);
      const paired = await request.post(`/api/pos/branches/${branch.id}/registers`, { headers, data: { name: `Split payment ${Date.now()}` } });
      expect(paired.status(), await paired.text()).toBe(201);
      const register = await paired.json();
      registerId = register.id;
      const registerHeaders = { Authorization: `Bearer ${register.token}` };
      const snapshotResponse = await request.get('/api/pos/register/snapshot', { headers: registerHeaders });
      expect(snapshotResponse.ok(), await snapshotResponse.text()).toBeTruthy();
      const snapshot = await snapshotResponse.json();
      const signedItem = snapshot.items.find((candidate: any) => candidate.id === item.id);
      const totalMinor = Number(signedItem.priceMinor);
      const cashMinor = Math.floor(totalMinor / 2);
      const upiMinor = totalMinor - cashMinor;
      const saleId = crypto.randomUUID();
      const sale = {
        id: saleId, number: `POS-${saleId.toUpperCase()}`, created: new Date().toISOString(),
        cashMinor, upiMinor, discountPercent: 0, discountReason: '', customerId: null,
        shiftId: crypto.randomUUID(), policy: snapshot.policy,
        lines: [{ itemId: signedItem.id, quantityMilli: 1000, quote: signedItem.quote, overrideReason: '' }], refunds: []
      };
      const synced = await request.post('/api/pos/register/sales', { headers: registerHeaders, data: sale });
      expect(synced.ok(), await synced.text()).toBeTruthy();
      saleCommitted = true;
      const invoice = await request.get(`/api/invoices/${saleId}`, { headers });
      expect(invoice.ok(), await invoice.text()).toBeTruthy();
      const invoiceData = (await invoice.json()).data;
      expect(Number(invoiceData.paidAmount)).toBe(totalMinor / 100);
      const payments = await request.get(`/api/invoices/${saleId}/payments`, { headers });
      expect(payments.ok(), await payments.text()).toBeTruthy();
      expect((await payments.json()).data.map((entry: any) => entry.method).sort()).toEqual(['cash', 'upi']);
      const reporting = await request.get(`/api/analytics/pos-summary/${session.user.tenantId}?branchId=${encodeURIComponent(branch.id)}`, { headers });
      expect(reporting.ok(), await reporting.text()).toBeTruthy();
      const totals = (await reporting.json()).totals;
      expect(Number(totals.posCashTotal)).toBeGreaterThanOrEqual(cashMinor / 100);
      expect(Number(totals.posUpiTotal)).toBeGreaterThanOrEqual(upiMinor / 100);

      const restored = await request.post(`/api/pos/branches/${branch.id}/stock/${encodeURIComponent(itemId)}`, {
        headers, data: { quantityMilli: 1000, kind: 'delivery', reason: 'Restore split-payment fixture stock' }
      });
      expect(restored.ok(), await restored.text()).toBeTruthy();
      stockRestored = true;
      expect(Number((await restored.json()).quantity)).toBe(baselineStock);
    } finally {
      if (saleCommitted && !stockRestored && itemId) {
        await request.post(`/api/pos/branches/${branch.id}/stock/${encodeURIComponent(itemId)}`, {
          headers, data: { quantityMilli: 1000, kind: 'delivery', reason: 'Restore interrupted split-payment fixture stock' }
        }).catch(() => undefined);
      }
      if (registerId) await request.patch(`/api/pos/branches/${branch.id}/registers/${registerId}/revoke`, { headers, data: {} });
    }
  });
});
