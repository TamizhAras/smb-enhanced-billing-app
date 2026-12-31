import { expect, test } from '@playwright/test';
import { authHeaders, branchesFor, login, uniqueRunName } from '../fixtures/api';

test.describe('Billing date-filter and reporting contracts', () => {
  test('filters invoices and summary statistics by issue-date range', async ({ request }) => {
    test.skip(!process.env.E2E_MUTATIONS, 'Opt-in mutation test; set E2E_MUTATIONS=1 explicitly.');

    const session = await login(request);
    const headers = authHeaders(session);
    const branchId = (await branchesFor(request, session))[0].id;
    const oldDate = '2020-01-15';
    const targetDate = new Date().toISOString().slice(0, 10);
    const invoiceIds: string[] = [];

    const createFixture = async (suffix: string, issueDate: string, amount: number) => {
      const response = await request.post('/api/invoices', {
        headers,
        data: {
          invoiceNumber: `E2E-DATE-${Date.now()}-${suffix}`,
          branchId,
          customerName: uniqueRunName(`Date filter ${suffix}`),
          issueDate,
          dueDate: issueDate,
          status: 'pending',
          items: [{ description: `Date filter ${suffix}`, quantity: 1, rate: amount, amount }],
          subtotal: amount,
          taxRate: 0,
          taxAmount: 0,
          totalAmount: amount,
          paidAmount: 0,
          outstandingAmount: amount,
          currency: 'INR',
          isRecurring: false
        }
      });
      expect(response.status(), await response.text()).toBe(201);
      const id = (await response.json()).data.id;
      invoiceIds.push(id);
      return id;
    };

    try {
      const oldId = await createFixture('old', oldDate, 111);
      const targetId = await createFixture('target', targetDate, 222);

      const filtered = await request.get(`/api/invoices?startDate=${oldDate}&endDate=${targetDate}`, { headers });
      expect(filtered.ok(), await filtered.text()).toBeTruthy();
      const filteredRows = (await filtered.json()).data;
      expect(filteredRows.some((row: any) => row.id === oldId)).toBeTruthy();
      expect(filteredRows.some((row: any) => row.id === targetId)).toBeTruthy();

      const targetOnly = await request.get(`/api/invoices?startDate=${targetDate}&endDate=${targetDate}`, { headers });
      expect(targetOnly.ok(), await targetOnly.text()).toBeTruthy();
      const targetRows = (await targetOnly.json()).data;
      expect(targetRows.some((row: any) => row.id === targetId)).toBeTruthy();
      expect(targetRows.some((row: any) => row.id === oldId)).toBeFalsy();

      const stats = await request.get(`/api/invoices/stats/summary?startDate=${targetDate}&endDate=${targetDate}`, { headers });
      expect(stats.ok(), await stats.text()).toBeTruthy();
      const summary = (await stats.json()).data;
      expect(Number(summary.totalCount)).toBeGreaterThanOrEqual(1);
      expect(Number(summary.totalAmount)).toBeGreaterThanOrEqual(222);
    } finally {
      for (const id of invoiceIds) {
        const deleted = await request.delete(`/api/invoices/${id}`, { headers });
        expect(deleted.ok(), await deleted.text()).toBeTruthy();
      }
    }
  });

  test('scopes owner invoice, payment, alert, and summary feeds to a selected branch or all branches', async ({ request }) => {
    test.skip(!process.env.E2E_MUTATIONS, 'Opt-in mutation test; set E2E_MUTATIONS=1 explicitly.');

    const session = await login(request);
    const headers = authHeaders(session);
    const baseBranch = (await branchesFor(request, session))[0];
    let branchId: string | undefined;
    let invoiceId: string | undefined;
    try {
      const createdBranch = await request.post('/api/branches', {
        headers, data: { name: uniqueRunName('Billing scope branch'), type: 'retail' }
      });
      expect(createdBranch.status(), await createdBranch.text()).toBe(201);
      branchId = (await createdBranch.json()).id;

      const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
      const createdInvoice = await request.post('/api/invoices', {
        headers,
        data: {
          invoiceNumber: `E2E-BRANCH-SCOPE-${Date.now()}`,
          branchId,
          customerName: uniqueRunName('Billing branch scope'),
          issueDate: yesterday,
          dueDate: yesterday,
          status: 'pending',
          items: [{ description: 'Branch scope fixture', quantity: 1, rate: 240, amount: 240 }],
          subtotal: 240,
          taxRate: 0,
          taxAmount: 0,
          totalAmount: 240,
          paidAmount: 0,
          outstandingAmount: 240,
          currency: 'INR',
          isRecurring: true,
          recurringFrequency: 'monthly',
          recurringEndDate: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10)
        }
      });
      expect(createdInvoice.status(), await createdInvoice.text()).toBe(201);
      invoiceId = (await createdInvoice.json()).data.id;

      const payment = await request.post(`/api/invoices/${invoiceId}/payments`, {
        headers, data: { amount: 40, method: 'upi', reference: 'E2E-BRANCH-SCOPE', paymentDate: new Date().toISOString() }
      });
      expect(payment.status(), await payment.text()).toBe(201);

      const selected = await request.get(`/api/invoices?branchId=${branchId}`, { headers });
      expect(selected.ok(), await selected.text()).toBeTruthy();
      expect((await selected.json()).data.some((row: any) => row.id === invoiceId)).toBeTruthy();

      const base = await request.get(`/api/invoices?branchId=${baseBranch.id}`, { headers });
      expect(base.ok(), await base.text()).toBeTruthy();
      expect((await base.json()).data.some((row: any) => row.id === invoiceId)).toBeFalsy();

      const all = await request.get('/api/invoices?branchId=all', { headers });
      expect(all.ok(), await all.text()).toBeTruthy();
      expect((await all.json()).data.some((row: any) => row.id === invoiceId)).toBeTruthy();

      const stats = await request.get(`/api/invoices/stats/summary?branchId=${branchId}`, { headers });
      expect(stats.ok(), await stats.text()).toBeTruthy();
      expect(Number((await stats.json()).data.totalCount)).toBeGreaterThanOrEqual(1);

      const payments = await request.get(`/api/invoices/payments/all?branchId=${branchId}&method=upi`, { headers });
      expect(payments.ok(), await payments.text()).toBeTruthy();
      expect((await payments.json()).data.some((row: any) => String(row.invoiceId) === String(invoiceId))).toBeTruthy();

      const overdue = await request.get(`/api/invoices/alerts/overdue?branchId=${branchId}`, { headers });
      expect(overdue.ok(), await overdue.text()).toBeTruthy();
      expect((await overdue.json()).data.some((row: any) => row.id === invoiceId)).toBeTruthy();

      const recurring = await request.get(`/api/invoices/alerts/recurring?branchId=${branchId}`, { headers });
      expect(recurring.ok(), await recurring.text()).toBeTruthy();
      expect((await recurring.json()).data.some((row: any) => row.id === invoiceId)).toBeTruthy();
    } finally {
      if (invoiceId) {
        const deleted = await request.delete(`/api/invoices/${invoiceId}`, { headers });
        expect(deleted.ok(), await deleted.text()).toBeTruthy();
      }
      if (branchId) {
        const deleted = await request.delete(`/api/branches/${branchId}`, { headers });
        expect(deleted.ok(), await deleted.text()).toBeTruthy();
      }
    }
  });

  test('rejects manager reads and mutations for an invoice outside the assigned branch', async ({ request }) => {
    test.skip(!process.env.E2E_MUTATIONS, 'Opt-in mutation test; set E2E_MUTATIONS=1 explicitly.');

    const owner = await login(request);
    const ownerHeaders = authHeaders(owner);
    let branchId: string | undefined;
    let invoiceId: string | undefined;
    try {
      const managerLogin = await request.post('/api/auth/login', { data: { username: 'manager1', password: 'manager123' } });
      expect(managerLogin.ok(), await managerLogin.text()).toBeTruthy();
      const manager = await managerLogin.json();
      expect(manager.user.role).toBe('manager');

      const createdBranch = await request.post('/api/branches', {
        headers: ownerHeaders, data: { name: uniqueRunName('Mgr bill sec'), type: 'retail' }
      });
      expect(createdBranch.status(), await createdBranch.text()).toBe(201);
      branchId = (await createdBranch.json()).id;
      expect(branchId).not.toBe(manager.user.branchId);

      const createdInvoice = await request.post('/api/invoices', {
        headers: ownerHeaders,
        data: {
          invoiceNumber: `E2E-MANAGER-BILLING-${Date.now()}`,
          branchId,
          customerName: uniqueRunName('Manager billing security'),
          issueDate: new Date().toISOString().slice(0, 10),
          dueDate: new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10),
          status: 'pending',
          items: [{ description: 'Manager security fixture', quantity: 1, rate: 75, amount: 75 }],
          subtotal: 75, taxRate: 0, taxAmount: 0, totalAmount: 75,
          paidAmount: 0, outstandingAmount: 75, currency: 'INR', isRecurring: false
        }
      });
      expect(createdInvoice.status(), await createdInvoice.text()).toBe(201);
      invoiceId = (await createdInvoice.json()).data.id;

      const managerHeaders = authHeaders(manager);
      expect((await request.get(`/api/invoices?branchId=${branchId}`, { headers: managerHeaders })).status()).toBe(403);
      expect((await request.get(`/api/invoices/${invoiceId}`, { headers: managerHeaders })).status()).toBe(403);
      expect((await request.get(`/api/invoices/stats/summary?branchId=${branchId}`, { headers: managerHeaders })).status()).toBe(403);
      expect((await request.get(`/api/invoices/payments/all?branchId=${branchId}`, { headers: managerHeaders })).status()).toBe(403);
      expect((await request.patch(`/api/invoices/${invoiceId}/status`, { headers: managerHeaders, data: { status: 'paid' } })).status()).toBe(403);
      expect((await request.post(`/api/invoices/${invoiceId}/payments`, { headers: managerHeaders, data: { amount: 10, method: 'cash' } })).status()).toBe(403);
      expect((await request.put(`/api/invoices/${invoiceId}`, { headers: managerHeaders, data: { notes: 'Unauthorized edit' } })).status()).toBe(403);
      expect((await request.delete(`/api/invoices/${invoiceId}`, { headers: managerHeaders })).status()).toBe(403);
    } finally {
      if (invoiceId) {
        const deleted = await request.delete(`/api/invoices/${invoiceId}`, { headers: ownerHeaders });
        expect(deleted.ok(), await deleted.text()).toBeTruthy();
      }
      if (branchId) {
        const deleted = await request.delete(`/api/branches/${branchId}`, { headers: ownerHeaders });
        expect(deleted.ok(), await deleted.text()).toBeTruthy();
      }
    }
  });
});
