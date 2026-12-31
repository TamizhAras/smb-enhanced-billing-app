import { expect, test } from '@playwright/test';
import { authHeaders, branchesFor, login } from '../fixtures/api';

test.describe('POS return synchronization contracts', () => {
  test('replays an identical return request and rejects altered or malformed requests', async ({ request }) => {
    test.skip(!process.env.E2E_MUTATIONS, 'Opt-in mutation test; set E2E_MUTATIONS=1 explicitly.');
    const session = await login(request);
    const headers = authHeaders(session);
    const branch = (await branchesFor(request, session))[0];
    let registerId: string | undefined;
    let secondRegisterId: string | undefined;
    try {
      const paired = await request.post(`/api/pos/branches/${branch.id}/registers`, { headers, data: { name: `Return contract ${Date.now()}` } });
      expect(paired.status(), await paired.text()).toBe(201);
      const register = await paired.json();
      registerId = register.id;
      const registerHeaders = { Authorization: `Bearer ${register.token}` };
      const payload = { id: crypto.randomUUID(), receiptNumber: `E2E-RETURN-${Date.now()}`, reason: 'Automation return request' };

      const first = await request.post('/api/pos/register/return-requests', { headers: registerHeaders, data: payload });
      expect(first.ok(), await first.text()).toBeTruthy();
      expect((await first.json()).id).toBe(payload.id);

      const replay = await request.post('/api/pos/register/return-requests', { headers: registerHeaders, data: payload });
      expect(replay.ok(), await replay.text()).toBeTruthy();
      expect((await replay.json()).id).toBe(payload.id);

      const secondPaired = await request.post(`/api/pos/branches/${branch.id}/registers`, { headers, data: { name: `Return contract second ${Date.now()}` } });
      expect(secondPaired.status(), await secondPaired.text()).toBe(201);
      const second = await secondPaired.json();
      secondRegisterId = second.id;
      const crossRegister = await request.post('/api/pos/register/return-requests', {
        headers: { Authorization: `Bearer ${second.token}` }, data: payload
      });
      expect(crossRegister.status()).toBe(409);

      const altered = await request.post('/api/pos/register/return-requests', {
        headers: registerHeaders, data: { ...payload, reason: 'Altered details' }
      });
      expect(altered.status()).toBe(409);

      const malformed = await request.post('/api/pos/register/return-requests', {
        headers: registerHeaders, data: { id: crypto.randomUUID(), receiptNumber: '', reason: '' }
      });
      expect(malformed.status()).toBe(400);
    } finally {
      if (registerId) await request.patch(`/api/pos/branches/${branch.id}/registers/${registerId}/revoke`, { headers, data: {} });
      if (secondRegisterId) await request.patch(`/api/pos/branches/${branch.id}/registers/${secondRegisterId}/revoke`, { headers, data: {} });
    }
  });

  test('rejects a receipt number from another tenant', async ({ request }) => {
    test.skip(!process.env.E2E_MUTATIONS, 'Opt-in mutation test; set E2E_MUTATIONS=1 explicitly.');
    const owner = await login(request);
    const ownerHeaders = authHeaders(owner);
    const branch = (await branchesFor(request, owner))[0];
    const invoiceNumber = `E2E-CROSS-TENANT-RETURN-${Date.now()}`;
    let invoiceId: string | undefined;
    let foreignRegisterId: string | undefined;
    try {
      const invoice = await request.post('/api/invoices', {
        headers: ownerHeaders,
        data: {
          invoiceNumber, branchId: branch.id, customerName: 'Cross-tenant return fixture',
          issueDate: new Date().toISOString().slice(0, 10), dueDate: new Date().toISOString().slice(0, 10),
          status: 'paid', items: [{ description: 'Return fixture', quantity: 1, rate: 10, amount: 10 }],
          subtotal: 10, taxRate: 0, taxAmount: 0, totalAmount: 10, paidAmount: 10,
          outstandingAmount: 0, currency: 'INR', isRecurring: false
        }
      });
      expect(invoice.status(), await invoice.text()).toBe(201);
      invoiceId = (await invoice.json()).data.id;

      const foreignLogin = await request.post('/api/auth/login', { data: { username: 'abcadmin', password: 'abc123' } });
      expect(foreignLogin.ok(), await foreignLogin.text()).toBeTruthy();
      const foreign = await foreignLogin.json();
      const foreignBranch = (await branchesFor(request, foreign))[0];
      const paired = await request.post(`/api/pos/branches/${foreignBranch.id}/registers`, {
        headers: authHeaders(foreign), data: { name: `Foreign return ${Date.now()}` }
      });
      expect(paired.status(), await paired.text()).toBe(201);
      const register = await paired.json();
      foreignRegisterId = register.id;

      const response = await request.post('/api/pos/register/return-requests', {
        headers: { Authorization: `Bearer ${register.token}` },
        data: { id: crypto.randomUUID(), receiptNumber: invoiceNumber, reason: 'Cross-tenant return attempt' }
      });
      expect(response.status(), await response.text()).toBe(403);
    } finally {
      if (foreignRegisterId) {
        const foreignLogin = await request.post('/api/auth/login', { data: { username: 'abcadmin', password: 'abc123' } });
        if (foreignLogin.ok()) {
          const foreign = await foreignLogin.json();
          const foreignBranch = (await branchesFor(request, foreign))[0];
          await request.patch(`/api/pos/branches/${foreignBranch.id}/registers/${foreignRegisterId}/revoke`, { headers: authHeaders(foreign), data: {} }).catch(() => undefined);
        }
      }
      if (invoiceId) {
        const deleted = await request.delete(`/api/invoices/${invoiceId}`, { headers: ownerHeaders });
        expect(deleted.ok(), await deleted.text()).toBeTruthy();
      }
    }
  });
});
