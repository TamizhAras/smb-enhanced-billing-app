import { expect, test } from '@playwright/test';
import { authHeaders, branchesFor, login, uniqueRunName } from '../fixtures/api';

test.describe('POS measured and service checkout contracts', () => {
  test('accepts measured quantities and does not create service stock movements', async ({ request }) => {
    test.skip(!process.env.E2E_MUTATIONS, 'Opt-in mutation test; set E2E_MUTATIONS=1 explicitly.');

    const session = await login(request);
    const headers = authHeaders(session);
    const branch = (await branchesFor(request, session))[0];
    const measuredName = uniqueRunName('Measured POS fixture');
    const serviceName = uniqueRunName('Service POS fixture');
    const measuredBarcode = `E2E-MEASURED-${Date.now()}`;
    const serviceBarcode = `E2E-SERVICE-${Date.now()}`;
    let measuredProductId: string | undefined;
    let serviceProductId: string | undefined;
    let registerId: string | undefined;
    let stockRestored = false;
    let saleCommitted = false;
    try {
      const measuredProduct = await request.post('/api/catalog/products', {
        headers,
        data: { name: measuredName, kind: 'measured', items: [{ unit: 'kg', barcode: measuredBarcode, defaultPriceMinor: 2500 }] }
      });
      expect(measuredProduct.status(), await measuredProduct.text()).toBe(201);
      measuredProductId = (await measuredProduct.json()).id;

      const serviceProduct = await request.post('/api/catalog/products', {
        headers,
        data: { name: serviceName, kind: 'service', items: [{ unit: 'job', barcode: serviceBarcode, defaultPriceMinor: 5000 }] }
      });
      expect(serviceProduct.status(), await serviceProduct.text()).toBe(201);
      serviceProductId = (await serviceProduct.json()).id;

      const catalog = await request.get(`/api/catalog?branchId=${branch.id}`, { headers });
      expect(catalog.ok(), await catalog.text()).toBeTruthy();
      const rows = await catalog.json();
      const measured = rows.find((row: any) => row.productId === measuredProductId);
      const service = rows.find((row: any) => row.productId === serviceProductId);
      expect(measured).toBeTruthy();
      expect(service).toBeTruthy();

      const stocked = await request.post(`/api/pos/branches/${branch.id}/stock/${measured.itemId}`, {
        headers, data: { quantityMilli: 5000, kind: 'delivery', reason: 'Seed measured checkout fixture' }
      });
      expect(stocked.ok(), await stocked.text()).toBeTruthy();

      const paired = await request.post(`/api/pos/branches/${branch.id}/registers`, {
        headers, data: { name: uniqueRunName('Measured service register') }
      });
      expect(paired.status(), await paired.text()).toBe(201);
      const register = await paired.json();
      registerId = register.id;
      const registerHeaders = { Authorization: `Bearer ${register.token}` };
      const snapshotResponse = await request.get('/api/pos/register/snapshot', { headers: registerHeaders });
      expect(snapshotResponse.ok(), await snapshotResponse.text()).toBeTruthy();
      const snapshot = await snapshotResponse.json();
      const signedMeasured = snapshot.items.find((item: any) => item.id === measured.itemId);
      const signedService = snapshot.items.find((item: any) => item.id === service.itemId);
      expect(signedMeasured?.kind).toBe('measured');
      expect(signedService?.kind).toBe('service');

      const saleId = crypto.randomUUID();
      const measuredTotal = Math.round(Number(signedMeasured.priceMinor) * 1500 / 1000);
      const serviceTotal = Number(signedService.priceMinor);
      const sale = {
        id: saleId,
        number: `POS-${saleId.toUpperCase()}`,
        created: new Date().toISOString(),
        cashMinor: measuredTotal + serviceTotal,
        upiMinor: 0,
        discountPercent: 0,
        discountReason: '',
        customerId: null,
        shiftId: crypto.randomUUID(),
        policy: snapshot.policy,
        lines: [
          { itemId: signedMeasured.id, quantityMilli: 1500, quote: signedMeasured.quote, overrideReason: '' },
          { itemId: signedService.id, quantityMilli: 1000, quote: signedService.quote, overrideReason: '' }
        ],
        refunds: []
      };
      const synced = await request.post('/api/pos/register/sales', { headers: registerHeaders, data: sale });
      expect(synced.ok(), await synced.text()).toBeTruthy();
      saleCommitted = true;

      const adminResponse = await request.get(`/api/pos/branches/${branch.id}/admin`, { headers });
      expect(adminResponse.ok(), await adminResponse.text()).toBeTruthy();
      const admin = await adminResponse.json();
      const measuredAfter = admin.items.find((item: any) => item.id === measured.itemId);
      const serviceAfter = admin.items.find((item: any) => item.id === service.itemId);
      expect(Number(measuredAfter.stock)).toBe(3.5);
      expect(Number(serviceAfter.stock)).toBe(0);
      expect(admin.movements.some((movement: any) => movement.saleId === saleId && movement.itemId === measured.itemId && Number(movement.change) === -1.5)).toBeTruthy();
      expect(admin.movements.some((movement: any) => movement.saleId === saleId && movement.itemId === service.itemId)).toBeFalsy();
    } finally {
      if (saleCommitted) {
        // Restore through the measured catalog item when it is still present.
        try {
          const catalog = await request.get(`/api/catalog?branchId=${branch.id}`, { headers });
          const measured = (await catalog.json()).find((row: any) => row.productId === measuredProductId);
          if (measured) {
            const restored = await request.post(`/api/pos/branches/${branch.id}/stock/${measured.itemId}`, {
              headers, data: { quantityMilli: 1500, kind: 'delivery', reason: 'Restore measured checkout fixture stock' }
            });
            stockRestored = restored.ok();
          }
        } catch { /* preserve audit evidence if cleanup cannot reach the service */ }
      }
      if (registerId) await request.patch(`/api/pos/branches/${branch.id}/registers/${registerId}/revoke`, { headers, data: {} }).catch(() => undefined);
      if (!saleCommitted) {
        if (measuredProductId) await request.delete(`/api/catalog/products/${measuredProductId}`, { headers }).catch(() => undefined);
        if (serviceProductId) await request.delete(`/api/catalog/products/${serviceProductId}`, { headers }).catch(() => undefined);
      } else {
        test.info().annotations.push({ type: 'audit-fixture', description: `Retained measured/service POS sale; stock restored=${stockRestored}` });
      }
    }
  });
});
