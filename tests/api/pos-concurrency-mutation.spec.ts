import { expect, test } from '@playwright/test';
import { authHeaders, branchesFor, login } from '../fixtures/api';

test.describe('POS concurrent synchronization contracts', () => {
  test('serializes two register uploads and exposes an oversell review when stock is exhausted', async ({ request }) => {
    test.skip(!process.env.E2E_MUTATIONS, 'Opt-in mutation test; set E2E_MUTATIONS=1 explicitly.');
    const owner = await login(request);
    const headers = authHeaders(owner);
    const branch = (await branchesFor(request, owner))[0];
    let firstRegisterId: string | undefined;
    let secondRegisterId: string | undefined;
    let itemId: string | undefined;
    let baselineStock = 0;
    let stockWasPrepared = false;
    let stockWasRestored = false;
    try {
      const beforeResponse = await request.get(`/api/pos/branches/${branch.id}/admin`, { headers });
      expect(beforeResponse.ok(), await beforeResponse.text()).toBeTruthy();
      const before = await beforeResponse.json();
      const item = before.items.find((candidate: any) => candidate.kind !== 'service' && candidate.kind !== 'measured' && Number(candidate.stock) >= 1 && Number(candidate.priceMinor) > 0);
      expect(item, 'a stocked countable item is required for concurrency coverage').toBeTruthy();
      itemId = item.id;
      baselineStock = Number(item.stock);

      // Start from exactly one unit so the two simultaneous uploads exercise the review path.
      const prepared = await request.post(`/api/pos/branches/${branch.id}/stock/${encodeURIComponent(itemId)}`, {
        headers, data: { quantityMilli: 1000, kind: 'count', reason: 'Prepare concurrent upload fixture' }
      });
      expect(prepared.ok(), await prepared.text()).toBeTruthy();
      stockWasPrepared = true;

      const pair = async (name: string) => {
        const response = await request.post(`/api/pos/branches/${branch.id}/registers`, { headers, data: { name } });
        expect(response.status(), await response.text()).toBe(201);
        return response.json();
      };
      const [first, second] = await Promise.all([
        pair(`Concurrent register A ${Date.now()}`),
        pair(`Concurrent register B ${Date.now()}`)
      ]);
      firstRegisterId = first.id;
      secondRegisterId = second.id;
      const firstHeaders = { Authorization: `Bearer ${first.token}` };
      const secondHeaders = { Authorization: `Bearer ${second.token}` };
      const [firstSnapshotResponse, secondSnapshotResponse] = await Promise.all([
        request.get('/api/pos/register/snapshot', { headers: firstHeaders }),
        request.get('/api/pos/register/snapshot', { headers: secondHeaders })
      ]);
      expect(firstSnapshotResponse.ok(), await firstSnapshotResponse.text()).toBeTruthy();
      expect(secondSnapshotResponse.ok(), await secondSnapshotResponse.text()).toBeTruthy();
      const firstSnapshot = await firstSnapshotResponse.json();
      const secondSnapshot = await secondSnapshotResponse.json();
      const firstItem = firstSnapshot.items.find((candidate: any) => candidate.id === itemId);
      const secondItem = secondSnapshot.items.find((candidate: any) => candidate.id === itemId);
      expect(firstItem).toBeTruthy();
      expect(secondItem).toBeTruthy();

      const makeSale = (signedItem: any) => {
        const id = crypto.randomUUID();
        return {
          id, number: `POS-${id.toUpperCase()}`, created: new Date().toISOString(),
          cashMinor: Number(signedItem.priceMinor), upiMinor: 0, discountPercent: 0, discountReason: '',
          customerId: null, shiftId: crypto.randomUUID(), policy: signedItem.snapshotPolicy,
          lines: [{ itemId: signedItem.id, quantityMilli: 1000, quote: signedItem.quote, overrideReason: '' }], refunds: []
        };
      };
      const firstSale = makeSale({ ...firstItem, snapshotPolicy: firstSnapshot.policy });
      const secondSale = makeSale({ ...secondItem, snapshotPolicy: secondSnapshot.policy });
      const [firstUpload, secondUpload] = await Promise.all([
        request.post('/api/pos/register/sales', { headers: firstHeaders, data: firstSale }),
        request.post('/api/pos/register/sales', { headers: secondHeaders, data: secondSale })
      ]);
      expect(firstUpload.ok(), await firstUpload.text()).toBeTruthy();
      expect(secondUpload.ok(), await secondUpload.text()).toBeTruthy();

      const afterResponse = await request.get(`/api/pos/branches/${branch.id}/admin`, { headers });
      expect(afterResponse.ok(), await afterResponse.text()).toBeTruthy();
      const after = await afterResponse.json();
      const saleMovements = after.movements.filter((entry: any) => entry.kind === 'sale' && [firstSale.id, secondSale.id].includes(entry.saleId));
      expect(saleMovements).toHaveLength(2);
      expect(saleMovements.some((entry: any) => entry.needsReview)).toBeTruthy();

      const restored = await request.post(`/api/pos/branches/${branch.id}/stock/${encodeURIComponent(itemId)}`, {
        headers, data: { quantityMilli: baselineStock * 1000, kind: 'count', reason: 'Restore concurrent upload fixture stock' }
      });
      expect(restored.ok(), await restored.text()).toBeTruthy();
      stockWasRestored = true;
      expect(Number((await restored.json()).quantity)).toBe(baselineStock);
    } finally {
      if (stockWasPrepared && !stockWasRestored && itemId) {
        await request.post(`/api/pos/branches/${branch.id}/stock/${encodeURIComponent(itemId)}`, {
          headers, data: { quantityMilli: baselineStock * 1000, kind: 'count', reason: 'Restore interrupted concurrent upload fixture stock' }
        }).catch(() => undefined);
      }
      if (firstRegisterId) await request.patch(`/api/pos/branches/${branch.id}/registers/${firstRegisterId}/revoke`, { headers, data: {} });
      if (secondRegisterId) await request.patch(`/api/pos/branches/${branch.id}/registers/${secondRegisterId}/revoke`, { headers, data: {} });
    }
  });
});
