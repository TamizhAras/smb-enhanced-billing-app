import { expect, test, type APIRequestContext } from '@playwright/test';

type Session = { token: string; user: { id?: string; tenantId: string } };

async function signIn(request: APIRequestContext): Promise<Session> {
  const response = await request.post('/api/auth/login', {
    data: { username: process.env.E2E_USERNAME || 'admin', password: process.env.E2E_PASSWORD || 'admin123' }
  });
  expect(response.ok()).toBeTruthy();
  return response.json();
}

test.describe('POS idempotency contract', () => {
  test('replaying the same signed sale is accepted once', async ({ request }) => {
    test.skip(!process.env.E2E_MUTATIONS, 'Opt-in mutation test; set E2E_MUTATIONS=1 explicitly.');

    const session = await signIn(request);
    const headers = { Authorization: `Bearer ${session.token}` };
    const branchesResponse = await request.get(`/api/branches/${session.user.tenantId}`, { headers });
    expect(branchesResponse.ok()).toBeTruthy();
    const branches = await branchesResponse.json();
    expect(branches.length).toBeGreaterThan(0);
    const branch = branches[0];

    const adminBeforeResponse = await request.get(`/api/pos/branches/${branch.id}/admin`, { headers });
    expect(adminBeforeResponse.ok()).toBeTruthy();
    const adminBefore = await adminBeforeResponse.json();
    const item = adminBefore.items.find((candidate: any) => candidate.kind !== 'service' && Number(candidate.stock) > 0);
    expect(item).toBeTruthy();
    const baselineStock = Number(item.stock);
    const registerName = `Idempotency API ${Date.now()}`;
    let registerId: string | undefined;
    let secondRegisterId: string | undefined;

    try {
      const pairResponse = await request.post(`/api/pos/branches/${branch.id}/registers`, {
        headers,
        data: { name: registerName }
      });
      expect(pairResponse.status()).toBe(201);
      const pair = await pairResponse.json();
      registerId = pair.id;

      const secondPairResponse = await request.post(`/api/pos/branches/${branch.id}/registers`, {
        headers,
        data: { name: `Idempotency API second ${Date.now()}` }
      });
      expect(secondPairResponse.status(), await secondPairResponse.text()).toBe(201);
      const secondPair = await secondPairResponse.json();
      secondRegisterId = secondPair.id;

      const registerHeaders = { Authorization: `Bearer ${pair.token}` };
      const snapshotResponse = await request.get('/api/pos/register/snapshot', { headers: registerHeaders });
      expect(snapshotResponse.ok()).toBeTruthy();
      const snapshot = await snapshotResponse.json();
      const signedItem = snapshot.items.find((candidate: any) => candidate.id === item.id);
      expect(signedItem).toBeTruthy();

      const saleId = crypto.randomUUID();
      const sale = {
        id: saleId,
        number: `POS-${saleId.toUpperCase()}`,
        created: new Date().toISOString(),
        cashMinor: signedItem.priceMinor,
        upiMinor: 0,
        discountPercent: 0,
        discountReason: '',
        customerId: null,
        shiftId: crypto.randomUUID(),
        policy: snapshot.policy,
        lines: [{ itemId: signedItem.id, quantityMilli: 1000, quote: signedItem.quote, overrideReason: '' }],
        refunds: []
      };

      const first = await request.post('/api/pos/register/sales', { headers: registerHeaders, data: sale });
      expect(first.ok()).toBeTruthy();
      expect(await first.json()).toEqual({ id: saleId, duplicate: false });

      const replay = await request.post('/api/pos/register/sales', { headers: registerHeaders, data: sale });
      expect(replay.ok()).toBeTruthy();
      expect(await replay.json()).toEqual({ id: saleId, duplicate: true });

      // A retry arriving through another register must not create a second sale.
      const crossRegisterReplay = await request.post('/api/pos/register/sales', {
        headers: { Authorization: `Bearer ${secondPair.token}` }, data: sale
      });
      expect(crossRegisterReplay.status(), await crossRegisterReplay.text()).toBe(409);

      const adminAfterResponse = await request.get(`/api/pos/branches/${branch.id}/admin`, { headers });
      expect(adminAfterResponse.ok()).toBeTruthy();
      const adminAfter = await adminAfterResponse.json();
      const afterItem = adminAfter.items.find((candidate: any) => candidate.id === item.id);
      expect(Number(afterItem.stock)).toBe(baselineStock - 1);
    } finally {
      if (registerId) {
        await request.patch(`/api/pos/branches/${branch.id}/registers/${registerId}/revoke`, { headers, data: {} });
      }
      if (secondRegisterId) {
        await request.patch(`/api/pos/branches/${branch.id}/registers/${secondRegisterId}/revoke`, { headers, data: {} });
      }
    }
  });
});
