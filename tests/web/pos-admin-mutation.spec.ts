import { expect, test } from '../fixtures/auth';
import { authHeaders, branchesFor, login } from '../fixtures/api';

test.describe('POS administration UI mutation workflow', () => {
  test('updates checkout policies in the WebApp and restores the branch fixture', async ({ authenticatedPage: page, request }) => {
    test.skip(!process.env.E2E_MUTATIONS, 'Opt-in mutation test; set E2E_MUTATIONS=1 explicitly.');
    const session = await login(request);
    const headers = authHeaders(session);
    const branchId = (await branchesFor(request, session)).find((branch: any) => branch.id === session.user.branchId)?.id || (await branchesFor(request, session))[0].id;
    const beforeResponse = await request.get(`/api/pos/branches/${branchId}/admin`, { headers });
    expect(beforeResponse.ok(), await beforeResponse.text()).toBeTruthy();
    const before = (await beforeResponse.json()).settings;
    const changed = { discountLimit: Math.min(100, Number(before.discountLimit) + 1), partialPayments: !Boolean(before.partialPayments), upiId: 'automation.ui@upi', crossBranchReturns: !Boolean(before.crossBranchReturns) };
    try {
      await page.goto('/pos-admin');
      await expect(page.getByRole('heading', { name: 'Checkout policies' })).toBeVisible();
      await page.getByLabel(/Cashier discount limit/).fill(String(changed.discountLimit));
      const partial = page.getByLabel('Allow balances for registered customers');
      if ((await partial.isChecked()) !== changed.partialPayments) await partial.check();
      await page.getByLabel('Merchant UPI ID').fill(changed.upiId);
      const crossBranch = page.getByLabel(/returns from another branch/i);
      if ((await crossBranch.isChecked()) !== changed.crossBranchReturns) await crossBranch.check();
      await page.getByRole('button', { name: 'Save policies', exact: true }).click();
      await expect(page.getByText('POS policies saved.')).toBeVisible();

      const read = await request.get(`/api/pos/branches/${branchId}/admin`, { headers });
      expect(read.ok(), await read.text()).toBeTruthy();
      expect((await read.json()).settings).toEqual(changed);
    } finally {
      const restored = await request.put(`/api/pos/branches/${branchId}/settings`, {
        headers,
        data: { discountLimit: Number(before.discountLimit), partialPayments: Boolean(before.partialPayments), upiId: before.upiId || '', crossBranchReturns: Boolean(before.crossBranchReturns) }
      });
      expect(restored.ok(), await restored.text()).toBeTruthy();
    }
  });

  test('shows a cashier stock report and resolves it through the WebApp', async ({ authenticatedPage: page, request }) => {
    test.skip(!process.env.E2E_MUTATIONS, 'Opt-in mutation test; set E2E_MUTATIONS=1 explicitly.');
    const session = await login(request);
    const headers = authHeaders(session);
    const branchId = (await branchesFor(request, session))[0].id;
    const adminResponse = await request.get(`/api/pos/branches/${branchId}/admin`, { headers });
    expect(adminResponse.ok(), await adminResponse.text()).toBeTruthy();
    const item = (await adminResponse.json()).items.find((candidate: { id: string; kind: string }) => candidate.kind !== 'service');
    expect(item).toBeTruthy();
    let registerId: string | undefined;
    const reason = `UI cashier stock report ${Date.now()}`;
    const reportId = crypto.randomUUID();
    try {
      const paired = await request.post(`/api/pos/branches/${branchId}/registers`, { headers, data: { name: `UI stock report ${Date.now()}` } });
      expect(paired.status(), await paired.text()).toBe(201);
      const register = await paired.json();
      registerId = register.id;
      const created = await request.post('/api/pos/register/stock-reports', {
        headers: { Authorization: `Bearer ${register.token}` },
        data: { id: reportId, itemId: item.id, observedQuantityMilli: 1000, reason }
      });
      expect(created.status(), await created.text()).toBe(201);

      await page.goto('/pos-admin');
      await expect(page.getByRole('heading', { name: 'Cashier stock reports' })).toBeVisible();
      await expect(page.getByText(reason)).toBeVisible();
      await page.getByPlaceholder('Review note').fill('Count completed through WebApp');
      await page.getByRole('button', { name: 'Resolve report' }).click();
      await expect(page.getByText('Stock report resolved.')).toBeVisible();
      const reportRow = page.getByText(reason).locator('..');
      await expect(reportRow).toContainText('resolved');
      await expect(reportRow).toContainText('Count completed through WebApp');
    } finally {
      if (registerId) await request.patch(`/api/pos/branches/${branchId}/registers/${registerId}/revoke`, { headers, data: {} }).catch(() => undefined);
    }
  });
});
