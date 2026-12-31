import { expect, test } from '@playwright/test';
import { authHeaders, branchesFor, login } from '../fixtures/api';

test.describe('POS branch policy contracts', () => {
  test('updates and restores discount, partial-payment, and UPI settings', async ({ request }) => {
    test.skip(!process.env.E2E_MUTATIONS, 'Opt-in mutation test; set E2E_MUTATIONS=1 explicitly.');
    const session = await login(request);
    const headers = authHeaders(session);
    const branch = (await branchesFor(request, session))[0];
    const beforeResponse = await request.get(`/api/pos/branches/${branch.id}/admin`, { headers });
    expect(beforeResponse.ok()).toBeTruthy();
    const before = (await beforeResponse.json()).settings;
    const changed = { discountLimit: 15, partialPayments: true, upiId: 'automation@upi', crossBranchReturns: !Boolean(before.crossBranchReturns) };
    try {
      const updated = await request.put(`/api/pos/branches/${branch.id}/settings`, { headers, data: changed });
      expect(updated.ok(), await updated.text()).toBeTruthy();
      expect(await updated.json()).toEqual(changed);

      const read = await request.get(`/api/pos/branches/${branch.id}/admin`, { headers });
      expect((await read.json()).settings).toEqual(changed);
    } finally {
      const restored = await request.put(`/api/pos/branches/${branch.id}/settings`, {
        headers,
        data: { discountLimit: Number(before.discountLimit), partialPayments: Boolean(before.partialPayments), upiId: before.upiId || '', crossBranchReturns: Boolean(before.crossBranchReturns) }
      });
      expect(restored.ok(), await restored.text()).toBeTruthy();
    }
  });
});
