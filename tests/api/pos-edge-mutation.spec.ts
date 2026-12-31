import { expect, test } from '@playwright/test';
import { authHeaders, branchesFor, login } from '../fixtures/api';

test.describe('POS register edge contracts', () => {
  test('rejects a tampered signed catalog entry and blocks a revoked register', async ({ request }) => {
    test.skip(!process.env.E2E_MUTATIONS, 'Opt-in mutation test; set E2E_MUTATIONS=1 explicitly.');
    const session = await login(request);
    const headers = authHeaders(session);
    const branches = await branchesFor(request, session);
    const branch = branches[0];
    let registerId: string | undefined;
    let registerToken: string | undefined;
    try {
      const paired = await request.post(`/api/pos/branches/${branch.id}/registers`, {
        headers, data: { name: `Edge contract ${Date.now()}` }
      });
      expect(paired.status(), await paired.text()).toBe(201);
      const register = await paired.json();
      registerId = register.id;
      registerToken = register.token;
      const registerHeaders = { Authorization: `Bearer ${registerToken}` };
      const snapshotResponse = await request.get('/api/pos/register/snapshot', { headers: registerHeaders });
      expect(snapshotResponse.ok()).toBeTruthy();
      const snapshot = await snapshotResponse.json();
      const item = snapshot.items.find((candidate: any) => candidate.kind !== 'service' && Number(candidate.priceMinor) > 1);
      expect(item).toBeTruthy();

      const baseSale = {
        id: crypto.randomUUID(), number: '', created: new Date().toISOString(), cashMinor: 0, upiMinor: 0,
        discountPercent: 0, discountReason: '', customerId: null, shiftId: crypto.randomUUID(), policy: snapshot.policy,
        lines: [{ itemId: item.id, quantityMilli: 1000, quote: item.quote, overrideReason: '' }], refunds: []
      };
      baseSale.number = `POS-${baseSale.id.toUpperCase()}`;
      const underpaid = await request.post('/api/pos/register/sales', {
        headers: registerHeaders, data: { ...baseSale, cashMinor: item.priceMinor - 1 }
      });
      expect(underpaid.status()).toBe(400);
      const missingDiscountId = crypto.randomUUID();
      const missingDiscountReason = await request.post('/api/pos/register/sales', {
        headers: registerHeaders, data: { ...baseSale, id: missingDiscountId, number: `POS-${missingDiscountId.toUpperCase()}`, discountPercent: 1, cashMinor: item.priceMinor }
      });
      expect(missingDiscountReason.status()).toBe(400);

      const duplicateLineId = crypto.randomUUID();
      const duplicateLines = await request.post('/api/pos/register/sales', {
        headers: registerHeaders,
        data: {
          ...baseSale,
          id: duplicateLineId,
          number: `POS-${duplicateLineId.toUpperCase()}`,
          cashMinor: Number(item.priceMinor) * 2,
          lines: [
            { itemId: item.id, quantityMilli: 1000, quote: item.quote, overrideReason: '' },
            { itemId: item.id, quantityMilli: 1000, quote: item.quote, overrideReason: '' }
          ]
        }
      });
      expect(duplicateLines.status(), await duplicateLines.text()).toBe(400);

      const fractionalId = crypto.randomUUID();
      const fractionalCount = await request.post('/api/pos/register/sales', {
        headers: registerHeaders,
        data: {
          ...baseSale,
          id: fractionalId,
          number: `POS-${fractionalId.toUpperCase()}`,
          lines: [{ itemId: item.id, quantityMilli: 500, quote: item.quote, overrideReason: '' }]
        }
      });
      expect(fractionalCount.status(), await fractionalCount.text()).toBe(400);

      const tamperedSale = {
        id: crypto.randomUUID(), number: `EDGE-${Date.now()}`, created: new Date().toISOString(),
        cashMinor: item.priceMinor, upiMinor: 0, discountPercent: 0, discountReason: '', customerId: null,
        shiftId: crypto.randomUUID(), policy: snapshot.policy,
        lines: [{ itemId: item.id, quantityMilli: 1000, quote: `${item.quote}tampered`, overrideReason: '' }], refunds: []
      };
      const rejected = await request.post('/api/pos/register/sales', { headers: registerHeaders, data: tamperedSale });
      expect(rejected.status(), await rejected.text()).toBe(400);
      const malformedSale = {
        ...baseSale,
        id: crypto.randomUUID(),
        number: `POS-${crypto.randomUUID().toUpperCase()}`
      };
      malformedSale.number = `POS-${malformedSale.id.toUpperCase()}`;
      malformedSale.lines = [{ itemId: item.id, quantityMilli: 1000, quote: 'not-a-signed-quote', overrideReason: '' }];
      malformedSale.cashMinor = item.priceMinor;
      expect((await request.post('/api/pos/register/sales', { headers: registerHeaders, data: malformedSale })).status()).toBe(400);

      const revoked = await request.patch(`/api/pos/branches/${branch.id}/registers/${registerId}/revoke`, { headers, data: {} });
      expect(revoked.ok(), await revoked.text()).toBeTruthy();
      expect((await request.get('/api/pos/register/snapshot', { headers: registerHeaders })).status()).toBe(401);
      expect((await request.get('/api/pos/register/status', { headers: registerHeaders })).status()).toBe(401);
      // A queued offline sale must be rejected after the register is revoked;
      // the client retains the local receipt for recovery rather than creating
      // a server-side sale with the retired credential.
      const revokedQueueUpload = await request.post('/api/pos/register/sales', { headers: registerHeaders, data: baseSale });
      expect(revokedQueueUpload.status()).toBe(401);
      registerId = undefined;
    } finally {
      if (registerId) await request.patch(`/api/pos/branches/${branch.id}/registers/${registerId}/revoke`, { headers, data: {} });
    }
  });

  test('rejects a valid snapshot quote when replayed on another register', async ({ request }) => {
    test.skip(!process.env.E2E_MUTATIONS, 'Opt-in mutation test; set E2E_MUTATIONS=1 explicitly.');
    const session = await login(request);
    const headers = authHeaders(session);
    const branch = (await branchesFor(request, session))[0];
    const registerIds: string[] = [];
    try {
      const first = await request.post(`/api/pos/branches/${branch.id}/registers`, {
        headers, data: { name: `Snapshot owner A ${Date.now()}` }
      });
      expect(first.status(), await first.text()).toBe(201);
      const firstRegister = await first.json();
      registerIds.push(firstRegister.id);
      const firstHeaders = { Authorization: `Bearer ${firstRegister.token}` };
      const firstSnapshotResponse = await request.get('/api/pos/register/snapshot', { headers: firstHeaders });
      expect(firstSnapshotResponse.ok(), await firstSnapshotResponse.text()).toBeTruthy();
      const firstSnapshot = await firstSnapshotResponse.json();
      const item = firstSnapshot.items.find((candidate: any) => candidate.kind !== 'service' && Number(candidate.priceMinor) > 0);
      expect(item).toBeTruthy();

      const second = await request.post(`/api/pos/branches/${branch.id}/registers`, {
        headers, data: { name: `Snapshot owner B ${Date.now()}` }
      });
      expect(second.status(), await second.text()).toBe(201);
      const secondRegister = await second.json();
      registerIds.push(secondRegister.id);
      const saleId = crypto.randomUUID();
      const replayed = await request.post('/api/pos/register/sales', {
        headers: { Authorization: `Bearer ${secondRegister.token}` },
        data: {
          id: saleId, number: `POS-${saleId.toUpperCase()}`, created: new Date().toISOString(),
          cashMinor: Number(item.priceMinor), upiMinor: 0, discountPercent: 0, discountReason: '',
          customerId: null, shiftId: crypto.randomUUID(), policy: firstSnapshot.policy,
          lines: [{ itemId: item.id, quantityMilli: 1000, quote: item.quote, overrideReason: '' }], refunds: []
        }
      });
      expect(replayed.status()).toBe(400);
      expect((await request.get('/api/pos/register/status', { headers: { Authorization: `Bearer ${secondRegister.token}` } })).ok()).toBeTruthy();
    } finally {
      for (const registerId of registerIds) {
        const revoked = await request.patch(`/api/pos/branches/${branch.id}/registers/${registerId}/revoke`, { headers, data: {} });
        expect(revoked.ok(), await revoked.text()).toBeTruthy();
      }
    }
  });

  test('allows a manager on their branch and rejects cross-branch POS administration', async ({ request }) => {
    test.skip(!process.env.E2E_MUTATIONS, 'Opt-in mutation test; set E2E_MUTATIONS=1 explicitly.');
    const managerLogin = await request.post('/api/auth/login', { data: { username: 'manager1', password: 'manager123' } });
    expect(managerLogin.ok()).toBeTruthy();
    const manager = await managerLogin.json();
    const managerHeaders = authHeaders(manager);
    const managerBranches = await branchesFor(request, manager);
    const ownBranch = managerBranches.find((candidate: any) => candidate.id === manager.user.branchId) || managerBranches[0];
    let registerId: string | undefined;
    try {
      const paired = await request.post(`/api/pos/branches/${ownBranch.id}/registers`, {
        headers: managerHeaders, data: { name: `Manager edge ${Date.now()}` }
      });
      expect(paired.status(), await paired.text()).toBe(201);
      registerId = (await paired.json()).id;
      const owner = await login(request);
      const branches = await branchesFor(request, owner);
      const otherBranch = branches.find((candidate: any) => candidate.id !== ownBranch.id);
      if (otherBranch) {
        const crossBranch = await request.post(`/api/pos/branches/${otherBranch.id}/registers`, {
          headers: managerHeaders, data: { name: `Unauthorized manager ${Date.now()}` }
        });
        expect(crossBranch.status()).toBe(403);
      }
    } finally {
      if (registerId) await request.patch(`/api/pos/branches/${ownBranch.id}/registers/${registerId}/revoke`, { headers: managerHeaders, data: {} });
    }
  });

  test('publishes branch identity, business type, and only branch-visible customers in the signed snapshot', async ({ request }) => {
    test.skip(!process.env.E2E_MUTATIONS, 'Opt-in mutation test; set E2E_MUTATIONS=1 explicitly.');
    const session = await login(request);
    const headers = authHeaders(session);
    const branches = await branchesFor(request, session);
    const branch = branches[0];
    const otherBranch = branches.find((candidate: any) => candidate.id !== branch.id);
    test.skip(!otherBranch, 'The development fixture needs at least two branches for isolation coverage.');
    let registerId: string | undefined;
    const customerIds: string[] = [];
    try {
      const ownEmail = `snapshot-own-${Date.now()}@example.invalid`;
      const foreignEmail = `snapshot-other-${Date.now()}@example.invalid`;
      for (const [branchId, email, name] of [
        [branch.id, ownEmail, 'Snapshot own customer'],
        [otherBranch!.id, foreignEmail, 'Snapshot other customer']
      ] as const) {
        const created = await request.post('/api/customers', {
          headers, data: { branchId, name, email, type: 'registered' }
        });
        expect(created.status(), await created.text()).toBe(201);
        customerIds.push((await created.json()).data.id);
      }

      const paired = await request.post(`/api/pos/branches/${branch.id}/registers`, {
        headers, data: { name: `Snapshot branch scope ${Date.now()}` }
      });
      expect(paired.status(), await paired.text()).toBe(201);
      const register = await paired.json();
      registerId = register.id;
      const snapshotResponse = await request.get('/api/pos/register/snapshot', {
        headers: { Authorization: `Bearer ${register.token}` }
      });
      expect(snapshotResponse.ok(), await snapshotResponse.text()).toBeTruthy();
      const snapshot = await snapshotResponse.json();
      expect(snapshot.branchId).toBe(branch.id);
      expect(snapshot.branchName).toBe(branch.name);
      expect(snapshot.businessType).toBe(branch.businessType ?? branch.business_type);
      expect(snapshot.customers.some((customer: any) => customer.id === customerIds[0])).toBeTruthy();
      expect(snapshot.customers.some((customer: any) => customer.id === customerIds[1])).toBeFalsy();
    } finally {
      if (registerId) await request.patch(`/api/pos/branches/${branch.id}/registers/${registerId}/revoke`, { headers, data: {} }).catch(() => undefined);
      for (const customerId of customerIds) await request.delete(`/api/customers/${customerId}`, { headers }).catch(() => undefined);
    }
  });

  test('retains an older signed price quote while fresh snapshots publish the override', async ({ request }) => {
    test.skip(!process.env.E2E_MUTATIONS, 'Opt-in mutation test; set E2E_MUTATIONS=1 explicitly.');
    const session = await login(request);
    const headers = authHeaders(session);
    const branch = (await branchesFor(request, session))[0];
    const defaultPriceMinor = 1999;
    const changedPriceMinor = 2345;
    let productId: string | undefined;
    let registerId: string | undefined;
    try {
      const created = await request.post('/api/catalog/products', {
        headers,
        data: {
          name: `Offline price fixture ${Date.now()}`,
          kind: 'counted',
          items: [{ label: '', unit: 'piece', barcode: `E2E-OFFLINE-${Date.now()}`, defaultPriceMinor }]
        }
      });
      expect(created.status(), await created.text()).toBe(201);
      productId = (await created.json()).id;
      const catalog = await request.get(`/api/catalog?branchId=${branch.id}`, { headers });
      expect(catalog.ok(), await catalog.text()).toBeTruthy();
      const row = (await catalog.json()).find((item: any) => item.productId === productId);
      expect(row).toBeTruthy();

      const paired = await request.post(`/api/pos/branches/${branch.id}/registers`, {
        headers, data: { name: `Offline price register ${Date.now()}` }
      });
      expect(paired.status(), await paired.text()).toBe(201);
      const register = await paired.json();
      registerId = register.id;
      const registerHeaders = { Authorization: `Bearer ${register.token}` };
      const before = await request.get('/api/pos/register/snapshot', { headers: registerHeaders });
      expect(before.ok(), await before.text()).toBeTruthy();
      const oldSnapshot = await before.json();
      const oldItem = oldSnapshot.items.find((item: any) => item.id === row.itemId);
      expect(Number(oldItem.priceMinor)).toBe(defaultPriceMinor);

      const changed = await request.put(`/api/catalog/items/${row.itemId}/branches/${branch.id}/price`, {
        headers, data: { priceMinor: changedPriceMinor }
      });
      expect(changed.ok(), await changed.text()).toBeTruthy();
      const after = await request.get('/api/pos/register/snapshot', { headers: registerHeaders });
      expect(after.ok(), await after.text()).toBeTruthy();
      const newSnapshot = await after.json();
      expect(Number(newSnapshot.items.find((item: any) => item.id === row.itemId).priceMinor)).toBe(changedPriceMinor);
      // The register's previously downloaded quote remains available for an
      // offline cart; the sale itself is covered by the receipt/idempotency
      // contracts so this test can remain fully cleanup-safe.
      expect(typeof oldItem.quote).toBe('string');
      expect(oldItem.quote).not.toBe(newSnapshot.items.find((item: any) => item.id === row.itemId).quote);
    } finally {
      if (registerId) {
        const revoked = await request.patch(`/api/pos/branches/${branch.id}/registers/${registerId}/revoke`, { headers, data: {} });
        expect(revoked.ok(), await revoked.text()).toBeTruthy();
      }
      if (productId) {
        const deleted = await request.delete(`/api/catalog/products/${productId}`, { headers });
        expect(deleted.ok(), await deleted.text()).toBeTruthy();
      }
    }
  });
});
