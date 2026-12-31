import { expect, test } from '@playwright/test';
import { authHeaders, branchesFor, login, uniqueRunName } from '../fixtures/api';

test.describe('Inventory and catalog mutation contracts', () => {
  test('creates, adjusts, updates, and deletes an isolated inventory item', async ({ request }) => {
    test.skip(!process.env.E2E_MUTATIONS, 'Opt-in mutation test; set E2E_MUTATIONS=1 explicitly.');
    const session = await login(request);
    const headers = authHeaders(session);
    const branches = await branchesFor(request, session);
    const sku = `E2E-${Date.now()}`;
    let itemId: string | undefined;
    try {
      const createdResponse = await request.post('/api/inventory', {
        headers,
        data: {
          name: uniqueRunName('Inventory fixture'), sku, category: 'Automation',
          quantity: 5, min_stock_level: 2, cost_price: 10, selling_price: 25, branch_id: branches[0].id
        }
      });
      expect(createdResponse.status()).toBe(201);
      const created = await createdResponse.json();
      itemId = created.id;
      expect(Number(created.quantity)).toBe(5);

      const adjustedResponse = await request.post(`/api/inventory/${itemId}/adjust-stock`, {
        headers, data: { quantity_change: 2, reason: 'Automation receipt' }
      });
      expect(adjustedResponse.ok(), await adjustedResponse.text()).toBeTruthy();

      const negative = await request.post(`/api/inventory/${itemId}/adjust-stock`, {
        headers, data: { quantity_change: -8, reason: 'Automation negative-stock guard' }
      });
      expect(negative.status()).toBe(400);

      const updated = await request.put(`/api/inventory/${itemId}`, {
        headers, data: { name: 'Updated automation inventory', min_stock_level: 3 }
      });
      expect(updated.ok(), await updated.text()).toBeTruthy();
      expect((await updated.json()).name).toBe('Updated automation inventory');

      const readResponse = await request.get(`/api/inventory/${itemId}`, { headers });
      expect(readResponse.ok()).toBeTruthy();
      expect(Number((await readResponse.json()).quantity)).toBe(7);
    } finally {
      if (itemId) {
        const deleted = await request.delete(`/api/inventory/${itemId}`, { headers });
        expect(deleted.ok()).toBeTruthy();
      }
    }
  });

  test('sets and restores a branch catalog price override', async ({ request }) => {
    test.skip(!process.env.E2E_MUTATIONS, 'Opt-in mutation test; set E2E_MUTATIONS=1 explicitly.');
    const session = await login(request);
    const headers = authHeaders(session);
    const branches = await branchesFor(request, session);
    const branchId = branches[0].id;
    const beforeResponse = await request.get(`/api/catalog?branchId=${branchId}`, { headers });
    expect(beforeResponse.ok()).toBeTruthy();
    let items = await beforeResponse.json();
    let createdProductId: string | undefined;
    if (!items.length) {
      const productName = uniqueRunName('Catalog fixture');
      const created = await request.post('/api/catalog/products', {
        headers,
        data: {
          name: productName,
          kind: 'counted',
          items: [{ label: '', unit: 'piece', barcode: `E2E-${Date.now()}`, defaultPriceMinor: 2500 }]
        }
      });
      expect(created.status(), await created.text()).toBe(201);
      createdProductId = (await created.json()).id;
      const refreshed = await request.get(`/api/catalog?branchId=${branchId}`, { headers });
      expect(refreshed.ok()).toBeTruthy();
      items = await refreshed.json();
    }
    const item = items[0];
    expect(item).toBeTruthy();
    const original = item.branchPriceMinor;
    try {
      const updated = await request.put(`/api/catalog/items/${item.itemId}/branches/${branchId}/price`, {
        headers, data: { priceMinor: Number(item.defaultPriceMinor) + 111 }
      });
      expect(updated.ok()).toBeTruthy();
      const read = await request.get(`/api/catalog?branchId=${branchId}`, { headers });
      const changed = (await read.json()).find((candidate: any) => candidate.itemId === item.itemId);
      expect(Number(changed.branchPriceMinor)).toBe(Number(item.defaultPriceMinor) + 111);
    } finally {
      const restored = await request.put(`/api/catalog/items/${item.itemId}/branches/${branchId}/price`, {
        headers, data: { priceMinor: original === null ? null : Number(original) }
      });
      expect(restored.ok()).toBeTruthy();
      if (createdProductId) {
        const deleted = await request.delete(`/api/catalog/products/${createdProductId}`, { headers });
        expect(deleted.ok(), await deleted.text()).toBeTruthy();
      }
    }
  });

  test('publishes the branch price override in the signed POS snapshot', async ({ request }) => {
    test.skip(!process.env.E2E_MUTATIONS, 'Opt-in mutation test; set E2E_MUTATIONS=1 explicitly.');
    const session = await login(request);
    const headers = authHeaders(session);
    const branchId = (await branchesFor(request, session))[0].id;
    const barcode = `E2E-SNAPSHOT-${Date.now()}`;
    let productId: string | undefined;
    let registerId: string | undefined;
    try {
      const created = await request.post('/api/catalog/products', {
        headers,
        data: {
          name: uniqueRunName('POS snapshot price fixture'),
          kind: 'counted',
          items: [{ label: '', unit: 'piece', barcode, defaultPriceMinor: 1999 }]
        }
      });
      expect(created.status(), await created.text()).toBe(201);
      const product = await created.json();
      productId = product.id;
      const catalog = await request.get(`/api/catalog?branchId=${branchId}`, { headers });
      expect(catalog.ok(), await catalog.text()).toBeTruthy();
      const row = (await catalog.json()).find((item: any) => item.productId === productId);
      expect(row).toBeTruthy();

      const branchPriceMinor = 2345;
      const changed = await request.put(`/api/catalog/items/${row.itemId}/branches/${branchId}/price`, {
        headers, data: { priceMinor: branchPriceMinor }
      });
      expect(changed.ok(), await changed.text()).toBeTruthy();

      const paired = await request.post(`/api/pos/branches/${branchId}/registers`, {
        headers, data: { name: uniqueRunName('Snapshot register') }
      });
      expect(paired.status(), await paired.text()).toBe(201);
      const register = await paired.json();
      registerId = register.id;
      const snapshotResponse = await request.get('/api/pos/register/snapshot', {
        headers: { Authorization: `Bearer ${register.token}` }
      });
      expect(snapshotResponse.ok(), await snapshotResponse.text()).toBeTruthy();
      const snapshot = await snapshotResponse.json();
      const snapshotItem = snapshot.items.find((item: any) => item.id === row.itemId);
      expect(snapshotItem).toBeTruthy();
      expect(Number(snapshotItem.priceMinor)).toBe(branchPriceMinor);
      expect(typeof snapshotItem.quote).toBe('string');
    } finally {
      if (registerId) {
        const revoked = await request.patch(`/api/pos/branches/${branchId}/registers/${registerId}/revoke`, {
          headers, data: {}
        });
        expect(revoked.ok(), await revoked.text()).toBeTruthy();
      }
      if (productId) {
        const deleted = await request.delete(`/api/catalog/products/${productId}`, { headers });
        expect(deleted.ok(), await deleted.text()).toBeTruthy();
      }
    }
  });

  test('creates each supported catalog kind and cleans up every product', async ({ request }) => {
    test.skip(!process.env.E2E_MUTATIONS, 'Opt-in mutation test; set E2E_MUTATIONS=1 explicitly.');
    const session = await login(request);
    const headers = authHeaders(session);
    const kinds = [
      { kind: 'counted', items: [{ label: '', unit: 'piece', defaultPriceMinor: 1000 }] },
      { kind: 'variant', items: [{ label: 'Small', unit: 'piece', defaultPriceMinor: 1100 }, { label: 'Large', unit: 'piece', defaultPriceMinor: 1300 }] },
      { kind: 'measured', items: [{ label: '', unit: 'kg', defaultPriceMinor: 2500 }] },
      { kind: 'service', items: [{ label: '', unit: 'service', defaultPriceMinor: 5000 }] }
    ];
    const created: string[] = [];
    try {
      for (const [index, fixture] of kinds.entries()) {
        const items = fixture.items.map((item, itemIndex) => ({ ...item, barcode: `E2E-${Date.now()}-${index}-${itemIndex}` }));
        const response = await request.post('/api/catalog/products', {
          headers, data: { name: uniqueRunName(`Catalog ${fixture.kind}`), kind: fixture.kind, items }
        });
        expect(response.status(), await response.text()).toBe(201);
        created.push((await response.json()).id);
      }
      const catalog = await request.get('/api/catalog', { headers });
      expect(catalog.ok()).toBeTruthy();
      const rows = await catalog.json();
      for (const productId of created) expect(rows.some((row: any) => row.productId === productId)).toBeTruthy();
    } finally {
      for (const productId of created) {
        const deleted = await request.delete(`/api/catalog/products/${productId}`, { headers });
        expect(deleted.ok(), await deleted.text()).toBeTruthy();
      }
    }
  });

  test('surfaces low-stock and out-of-stock transitions through inventory alerts', async ({ request }) => {
    test.skip(!process.env.E2E_MUTATIONS, 'Opt-in mutation test; set E2E_MUTATIONS=1 explicitly.');
    const session = await login(request);
    const headers = authHeaders(session);
    const branchId = (await branchesFor(request, session))[0].id;
    let itemId: string | undefined;
    try {
      const created = await request.post('/api/inventory', {
        headers,
        data: {
          name: uniqueRunName('Alert inventory fixture'), sku: `E2E-ALERT-${Date.now()}`,
          category: 'Automation', quantity: 1, min_stock_level: 2, cost_price: 10, selling_price: 25,
          branch_id: branchId
        }
      });
      expect(created.status(), await created.text()).toBe(201);
      itemId = (await created.json()).id;

      const low = await request.get(`/api/inventory/alerts/low-stock?branch=${encodeURIComponent(branchId)}`, { headers });
      expect(low.ok(), await low.text()).toBeTruthy();
      expect((await low.json()).some((entry: any) => entry.id === itemId)).toBeTruthy();

      const emptied = await request.post(`/api/inventory/${itemId}/adjust-stock`, {
        headers, data: { quantity_change: -1, reason: 'Automation out-of-stock transition' }
      });
      expect(emptied.ok(), await emptied.text()).toBeTruthy();
      expect(Number((await emptied.json()).quantity)).toBe(0);

      const summary = await request.get(`/api/inventory/stats/summary?branch=${encodeURIComponent(branchId)}`, { headers });
      expect(summary.ok(), await summary.text()).toBeTruthy();
      expect(Number((await summary.json()).out_of_stock_count)).toBeGreaterThanOrEqual(1);
    } finally {
      if (itemId) {
        const deleted = await request.delete(`/api/inventory/${itemId}`, { headers });
        expect(deleted.ok(), await deleted.text()).toBeTruthy();
      }
    }
  });

  test('reconciles delivery and physical-count stock adjustments and rejects invalid operations', async ({ request }) => {
    test.skip(!process.env.E2E_MUTATIONS, 'Opt-in mutation test; set E2E_MUTATIONS=1 explicitly.');
    const session = await login(request);
    const headers = authHeaders(session);
    const branchId = (await branchesFor(request, session))[0].id;
    let inventoryId: string | undefined;
    try {
      const created = await request.post('/api/inventory', {
        headers,
        data: {
          name: uniqueRunName('Stock adjustment fixture'), sku: `E2E-STOCK-${Date.now()}`,
          category: 'Automation', quantity: 0, min_stock_level: 0, cost_price: 5, selling_price: 10,
          branch_id: branchId
        }
      });
      expect(created.status(), await created.text()).toBe(201);
      inventoryId = (await created.json()).id;
      const itemId = `inventory:${inventoryId}`;

      const counted = await request.post(`/api/pos/branches/${branchId}/stock/${itemId}`, {
        headers, data: { quantityMilli: 3000, kind: 'count', reason: 'Initial physical count' }
      });
      expect(counted.ok(), await counted.text()).toBeTruthy();
      expect(Number((await counted.json()).quantity)).toBe(3);

      const delivery = await request.post(`/api/pos/branches/${branchId}/stock/${itemId}`, {
        headers, data: { quantityMilli: 2000, kind: 'delivery', reason: 'Received replenishment' }
      });
      expect(delivery.ok(), await delivery.text()).toBeTruthy();
      expect(Number((await delivery.json()).quantity)).toBe(5);

      const recount = await request.post(`/api/pos/branches/${branchId}/stock/${itemId}`, {
        headers, data: { quantityMilli: 1_000, kind: 'count', reason: 'Cycle count correction' }
      });
      expect(recount.ok(), await recount.text()).toBeTruthy();
      expect(Number((await recount.json()).quantity)).toBe(1);

      expect((await request.post(`/api/pos/branches/${branchId}/stock/${itemId}`, {
        headers, data: { quantityMilli: 0, kind: 'delivery', reason: 'Invalid zero delivery' }
      })).status()).toBe(400);
      expect((await request.post(`/api/pos/branches/${branchId}/stock/${itemId}`, {
        headers, data: { quantityMilli: 1_000, kind: 'remove', reason: 'Unsupported adjustment' }
      })).status()).toBe(400);

      const admin = await request.get(`/api/pos/branches/${branchId}/admin`, { headers });
      expect(admin.ok(), await admin.text()).toBeTruthy();
      expect(Number((await admin.json()).items.find((item: any) => item.id === itemId).stock)).toBe(1);
    } finally {
      if (inventoryId) {
        const deleted = await request.delete(`/api/inventory/${inventoryId}`, { headers });
        expect(deleted.ok(), await deleted.text()).toBeTruthy();
      }
    }
  });

  test('rejects a duplicate catalog barcode without leaking the second product', async ({ request }) => {
    test.skip(!process.env.E2E_MUTATIONS, 'Opt-in mutation test; set E2E_MUTATIONS=1 explicitly.');
    const session = await login(request);
    const headers = authHeaders(session);
    const barcode = `E2E-BARCODE-${Date.now()}`;
    let productId: string | undefined;
    try {
      const first = await request.post('/api/catalog/products', {
        headers,
        data: { name: uniqueRunName('Barcode owner'), kind: 'counted', items: [{ label: '', unit: 'piece', barcode, defaultPriceMinor: 1000 }] }
      });
      expect(first.status(), await first.text()).toBe(201);
      productId = (await first.json()).id;
      const duplicate = await request.post('/api/catalog/products', {
        headers,
        data: { name: uniqueRunName('Barcode duplicate'), kind: 'counted', items: [{ label: '', unit: 'piece', barcode, defaultPriceMinor: 1200 }] }
      });
      expect(duplicate.status()).toBe(409);
    } finally {
      if (productId) {
        const deleted = await request.delete(`/api/catalog/products/${productId}`, { headers });
        expect(deleted.ok(), await deleted.text()).toBeTruthy();
      }
    }
  });

  test('rejects manager access to inventory items outside the assigned branch', async ({ request }) => {
    test.skip(!process.env.E2E_MUTATIONS, 'Opt-in mutation test; set E2E_MUTATIONS=1 explicitly.');
    const owner = await login(request);
    const ownerHeaders = authHeaders(owner);
    let branchId: string | undefined;
    let itemId: string | undefined;
    try {
      const managerLogin = await request.post('/api/auth/login', { data: { username: 'manager1', password: 'manager123' } });
      expect(managerLogin.ok(), await managerLogin.text()).toBeTruthy();
      const manager = await managerLogin.json();
      expect(manager.user.role).toBe('manager');

      const createdBranch = await request.post('/api/branches', {
        headers: ownerHeaders, data: { name: uniqueRunName('Mgr inv sec'), type: 'retail' }
      });
      expect(createdBranch.status(), await createdBranch.text()).toBe(201);
      branchId = (await createdBranch.json()).id;
      expect(branchId).not.toBe(manager.user.branchId);

      const createdItem = await request.post('/api/inventory', {
        headers: ownerHeaders,
        data: {
          name: uniqueRunName('Manager inventory security'), sku: `E2E-MGR-INV-${Date.now()}`,
          category: 'Automation', quantity: 5, min_stock_level: 1, cost_price: 10, selling_price: 25,
          branch_id: branchId
        }
      });
      expect(createdItem.status(), await createdItem.text()).toBe(201);
      itemId = (await createdItem.json()).id;
      const managerHeaders = authHeaders(manager);

      expect((await request.get(`/api/inventory/${itemId}`, { headers: managerHeaders })).status()).toBe(403);
      expect((await request.put(`/api/inventory/${itemId}`, { headers: managerHeaders, data: { name: 'Unauthorized update' } })).status()).toBe(403);
      expect((await request.post(`/api/inventory/${itemId}/adjust-stock`, { headers: managerHeaders, data: { quantity_change: 1, reason: 'Unauthorized adjustment' } })).status()).toBe(403);
      expect((await request.delete(`/api/inventory/${itemId}`, { headers: managerHeaders })).status()).toBe(403);
    } finally {
      if (itemId) {
        const deleted = await request.delete(`/api/inventory/${itemId}`, { headers: ownerHeaders });
        expect(deleted.ok(), await deleted.text()).toBeTruthy();
      }
      if (branchId) {
        const deleted = await request.delete(`/api/branches/${branchId}`, { headers: ownerHeaders });
        expect(deleted.ok(), await deleted.text()).toBeTruthy();
      }
    }
  });
});
