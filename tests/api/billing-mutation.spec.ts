import { expect, test } from '@playwright/test';
import { authHeaders, branchesFor, login, uniqueRunName } from '../fixtures/api';

test.describe('Billing mutation contract', () => {
  test('creates, reads, and removes an isolated invoice fixture', async ({ request }) => {
    test.skip(!process.env.E2E_MUTATIONS, 'Opt-in mutation test; set E2E_MUTATIONS=1 explicitly.');

    const session = await login(request);
    const headers = authHeaders(session);
    const branches = await branchesFor(request, session);
    const branchId = branches[0].id;
    const invoiceNumber = `E2E-${Date.now()}`;
    const invoice = {
      invoiceNumber,
      branchId,
      customerName: uniqueRunName('Billing fixture'),
      issueDate: new Date().toISOString().slice(0, 10),
      dueDate: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
      status: 'draft',
      items: [{ description: 'Automation fixture', quantity: 2, rate: 100, amount: 200 }],
      subtotal: 200,
      discountType: 'percentage',
      discountValue: 10,
      discountAmount: 20,
      taxRate: 18,
      taxAmount: 32.4,
      totalAmount: 212.4,
      paidAmount: 0,
      outstandingAmount: 212.4,
      currency: 'INR',
      isRecurring: false,
      tags: ['e2e-fixture']
    };

    let invoiceId: string | undefined;
    try {
      const createdResponse = await request.post('/api/invoices', { headers, data: invoice });
      expect(createdResponse.status()).toBe(201);
      const created = await createdResponse.json();
      expect(created.success).toBeTruthy();
      invoiceId = created.data.id;
      expect(created.data).toEqual(expect.objectContaining({
        invoiceNumber,
        branchId,
        subtotal: expect.anything(),
        totalAmount: expect.anything()
      }));

      const readResponse = await request.get(`/api/invoices/${invoiceId}`, { headers });
      expect(readResponse.ok()).toBeTruthy();
      const read = await readResponse.json();
      expect(read.data.invoiceNumber).toBe(invoiceNumber);
      expect(read.data.items).toHaveLength(1);

      const canceled = await request.patch(`/api/invoices/${invoiceId}/status`, { headers, data: { status: 'cancelled' } });
      expect(canceled.ok(), await canceled.text()).toBeTruthy();
      expect((await canceled.json()).data.status).toBe('cancelled');

      const invalidStatus = await request.patch(`/api/invoices/${invoiceId}/status`, {
        headers, data: { status: 'voided_by_automation' }
      });
      expect(invalidStatus.status(), await invalidStatus.text()).toBe(400);
    } finally {
      if (invoiceId) {
        const deleted = await request.delete(`/api/invoices/${invoiceId}`, { headers });
        expect(deleted.ok()).toBeTruthy();
      }
    }
  });

  test('records and removes a partial payment while preserving invoice balance', async ({ request }) => {
    test.skip(!process.env.E2E_MUTATIONS, 'Opt-in mutation test; set E2E_MUTATIONS=1 explicitly.');

    const session = await login(request);
    const headers = authHeaders(session);
    const branches = await branchesFor(request, session);
    const invoice = {
      invoiceNumber: `E2E-PAY-${Date.now()}`,
      branchId: branches[0].id,
      customerName: uniqueRunName('Payment fixture'),
      issueDate: new Date().toISOString().slice(0, 10),
      dueDate: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
      status: 'pending',
      items: [{ description: 'Payment fixture', quantity: 1, rate: 100, amount: 100 }],
      subtotal: 100,
      taxRate: 0,
      taxAmount: 0,
      totalAmount: 100,
      paidAmount: 0,
      outstandingAmount: 100,
      currency: 'INR',
      isRecurring: false
    };
    let invoiceId: string | undefined;
    let paymentId: string | undefined;
    try {
      const createdResponse = await request.post('/api/invoices', { headers, data: invoice });
      expect(createdResponse.status()).toBe(201);
      invoiceId = (await createdResponse.json()).data.id;

      const paymentResponse = await request.post(`/api/invoices/${invoiceId}/payments`, {
        headers,
        data: { amount: 40, method: 'cash', paymentDate: new Date().toISOString() }
      });
      expect(paymentResponse.status()).toBe(201);
      const payment = await paymentResponse.json();
      paymentId = payment.data.id;
      expect(Number(payment.data.amount)).toBe(40);

      const readResponse = await request.get(`/api/invoices/${invoiceId}`, { headers });
      const read = await readResponse.json();
      expect(Number(read.data.paidAmount)).toBe(40);
      expect(Number(read.data.outstandingAmount)).toBe(60);
      expect(read.data.status).toBe('partial');

      const edited = await request.put(`/api/invoices/payments/${paymentId}`, {
        headers, data: { amount: 50, method: 'upi', reference: 'E2E-EDIT' }
      });
      expect(edited.ok(), await edited.text()).toBeTruthy();
      expect(Number((await edited.json()).data.amount)).toBe(50);

      const overPayment = await request.post(`/api/invoices/${invoiceId}/payments`, {
        headers, data: { amount: 51, method: 'cash', paymentDate: new Date().toISOString() }
      });
      expect(overPayment.status()).toBe(400);

      const afterEdit = await request.get(`/api/invoices/${invoiceId}`, { headers });
      const editedInvoice = await afterEdit.json();
      expect(Number(editedInvoice.data.paidAmount)).toBe(50);
      expect(Number(editedInvoice.data.outstandingAmount)).toBe(50);
    } finally {
      if (paymentId) {
        const deletedPayment = await request.delete(`/api/invoices/payments/${paymentId}`, { headers });
        expect(deletedPayment.ok()).toBeTruthy();
      }
      if (invoiceId) {
        const deletedInvoice = await request.delete(`/api/invoices/${invoiceId}`, { headers });
        expect(deletedInvoice.ok()).toBeTruthy();
      }
    }
  });

  test('accepts every documented payment method and rejects unsupported methods', async ({ request }) => {
    test.skip(!process.env.E2E_MUTATIONS, 'Opt-in mutation test; set E2E_MUTATIONS=1 explicitly.');
    const session = await login(request);
    const headers = authHeaders(session);
    const branchId = (await branchesFor(request, session))[0].id;
    const methods = ['cash', 'card', 'bank_transfer', 'upi', 'cheque', 'online'];
    let invoiceId: string | undefined;
    const paymentIds: string[] = [];
    try {
      const created = await request.post('/api/invoices', {
        headers,
        data: {
          invoiceNumber: `E2E-METHODS-${Date.now()}`, branchId,
          customerName: uniqueRunName('Payment method fixture'),
          issueDate: new Date().toISOString().slice(0, 10),
          dueDate: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
          status: 'pending', items: [{ description: 'Payment method fixture', quantity: 1, rate: 600, amount: 600 }],
          subtotal: 600, taxRate: 0, taxAmount: 0, totalAmount: 600, paidAmount: 0, outstandingAmount: 600,
          currency: 'INR', isRecurring: false
        }
      });
      expect(created.status(), await created.text()).toBe(201);
      invoiceId = (await created.json()).data.id;

      const unsupported = await request.post(`/api/invoices/${invoiceId}/payments`, {
        headers, data: { amount: 1, method: 'crypto_wallet', paymentDate: new Date().toISOString() }
      });
      expect(unsupported.status(), await unsupported.text()).toBe(400);

      for (const method of methods) {
        const payment = await request.post(`/api/invoices/${invoiceId}/payments`, {
          headers, data: { amount: 100, method, paymentDate: new Date().toISOString() }
        });
        expect(payment.status(), await payment.text()).toBe(201);
        const data = (await payment.json()).data;
        paymentIds.push(data.id);
        expect(data.method).toBe(method);
      }

      const payments = await request.get(`/api/invoices/${invoiceId}/payments`, { headers });
      expect(payments.ok(), await payments.text()).toBeTruthy();
      const fixturePayments = (await payments.json()).data;
      expect(fixturePayments.map((entry: any) => entry.method).sort()).toEqual([...methods].sort());

      const invalidUpdate = await request.put(`/api/invoices/payments/${paymentIds[0]}`, {
        headers, data: { method: 'crypto_wallet' }
      });
      expect(invalidUpdate.status(), await invalidUpdate.text()).toBe(400);
    } finally {
      for (const paymentId of paymentIds) {
        const deleted = await request.delete(`/api/invoices/payments/${paymentId}`, { headers });
        expect(deleted.ok(), await deleted.text()).toBeTruthy();
      }
      if (invoiceId) {
        const deleted = await request.delete(`/api/invoices/${invoiceId}`, { headers });
        expect(deleted.ok(), await deleted.text()).toBeTruthy();
      }
    }
  });

  test('deletes a full payment and restores the invoice outstanding balance', async ({ request }) => {
    test.skip(!process.env.E2E_MUTATIONS, 'Opt-in mutation test; set E2E_MUTATIONS=1 explicitly.');
    const session = await login(request);
    const headers = authHeaders(session);
    const branchId = (await branchesFor(request, session))[0].id;
    const invoiceNumber = `E2E-PAY-DELETE-${Date.now()}`;
    let invoiceId: string | undefined;
    let paymentId: string | undefined;
    try {
      const created = await request.post('/api/invoices', {
        headers,
        data: {
          invoiceNumber, branchId, customerName: uniqueRunName('Payment delete fixture'),
          issueDate: new Date().toISOString().slice(0, 10),
          dueDate: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
          status: 'pending', items: [{ description: 'Payment delete fixture', quantity: 1, rate: 125, amount: 125 }],
          subtotal: 125, taxRate: 0, taxAmount: 0, totalAmount: 125, paidAmount: 0, outstandingAmount: 125,
          currency: 'INR', isRecurring: false
        }
      });
      expect(created.status(), await created.text()).toBe(201);
      invoiceId = (await created.json()).data.id;
      const payment = await request.post(`/api/invoices/${invoiceId}/payments`, {
        headers, data: { amount: 125, method: 'cash', paymentDate: new Date().toISOString() }
      });
      expect(payment.status(), await payment.text()).toBe(201);
      paymentId = (await payment.json()).data.id;
      const paid = await request.get(`/api/invoices/${invoiceId}`, { headers });
      expect(paid.ok(), await paid.text()).toBeTruthy();
      expect((await paid.json()).data.status).toBe('paid');

      const deleted = await request.delete(`/api/invoices/payments/${paymentId}`, { headers });
      expect(deleted.ok(), await deleted.text()).toBeTruthy();
      paymentId = undefined;
      const reopened = await request.get(`/api/invoices/${invoiceId}`, { headers });
      expect(reopened.ok(), await reopened.text()).toBeTruthy();
      const invoice = (await reopened.json()).data;
      expect(invoice.status).toBe('pending');
      expect(Number(invoice.paidAmount)).toBe(0);
      expect(Number(invoice.outstandingAmount)).toBe(125);
    } finally {
      if (paymentId) await request.delete(`/api/invoices/payments/${paymentId}`, { headers });
      if (invoiceId) {
        const deleted = await request.delete(`/api/invoices/${invoiceId}`, { headers });
        expect(deleted.ok(), await deleted.text()).toBeTruthy();
      }
    }
  });

  test('creates, updates, and deletes tenant-scoped tax and template metadata', async ({ request }) => {
    test.skip(!process.env.E2E_MUTATIONS, 'Opt-in mutation test; set E2E_MUTATIONS=1 explicitly.');
    const session = await login(request);
    const headers = authHeaders(session);
    let taxRateId: string | undefined;
    let templateId: string | undefined;
    try {
      const tax = await request.post('/api/invoices/meta/tax-rates', {
        headers, data: { name: uniqueRunName('Tax fixture'), rate: 7.5, description: 'Automation tax', isActive: true }
      });
      expect(tax.status(), await tax.text()).toBe(201);
      taxRateId = (await tax.json()).data.id;
      const updatedTax = await request.put(`/api/invoices/meta/tax-rates/${taxRateId}`, { headers, data: { rate: 8.25, isActive: false } });
      expect(updatedTax.ok(), await updatedTax.text()).toBeTruthy();
      expect(Number((await updatedTax.json()).data.rate)).toBe(8.25);

      const template = await request.post('/api/invoices/meta/templates', {
        headers, data: { name: uniqueRunName('Template fixture'), description: 'Automation template', layout: 'standard', colorScheme: 'blue', customFields: ['reference'] }
      });
      expect(template.status(), await template.text()).toBe(201);
      templateId = (await template.json()).data.id;
      const updatedTemplate = await request.put(`/api/invoices/meta/templates/${templateId}`, { headers, data: { description: 'Updated automation template' } });
      expect(updatedTemplate.ok(), await updatedTemplate.text()).toBeTruthy();
      expect((await updatedTemplate.json()).data.description).toBe('Updated automation template');
    } finally {
      if (taxRateId) {
        const deletedTax = await request.delete(`/api/invoices/meta/tax-rates/${taxRateId}`, { headers });
        expect(deletedTax.ok(), await deletedTax.text()).toBeTruthy();
      }
      if (templateId) {
        const deletedTemplate = await request.delete(`/api/invoices/meta/templates/${templateId}`, { headers });
        expect(deletedTemplate.ok(), await deletedTemplate.text()).toBeTruthy();
      }
    }
  });

  test('surfaces overdue and recurring invoices in their alert feeds', async ({ request }) => {
    test.skip(!process.env.E2E_MUTATIONS, 'Opt-in mutation test; set E2E_MUTATIONS=1 explicitly.');
    const session = await login(request);
    const headers = authHeaders(session);
    const branchId = (await branchesFor(request, session))[0].id;
    const invoiceNumber = `E2E-ALERT-${Date.now()}`;
    const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    const nextMonth = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
    let invoiceId: string | undefined;
    try {
      const created = await request.post('/api/invoices', {
        headers,
        data: {
          invoiceNumber, branchId, customerName: uniqueRunName('Alert fixture'), issueDate: yesterday,
          dueDate: yesterday, status: 'pending', items: [{ description: 'Alert fixture', quantity: 1, rate: 125, amount: 125 }],
          subtotal: 125, taxRate: 0, taxAmount: 0, totalAmount: 125, paidAmount: 0, outstandingAmount: 125,
          currency: 'INR', isRecurring: true, recurringFrequency: 'monthly', recurringEndDate: nextMonth
        }
      });
      expect(created.status(), await created.text()).toBe(201);
      invoiceId = (await created.json()).data.id;

      const overdue = await request.get('/api/invoices/alerts/overdue', { headers });
      expect(overdue.ok(), await overdue.text()).toBeTruthy();
      expect((await overdue.json()).data.some((entry: any) => entry.id === invoiceId)).toBeTruthy();

      const recurring = await request.get('/api/invoices/alerts/recurring', { headers });
      expect(recurring.ok(), await recurring.text()).toBeTruthy();
      expect((await recurring.json()).data.some((entry: any) => entry.id === invoiceId)).toBeTruthy();
    } finally {
      if (invoiceId) {
        const deleted = await request.delete(`/api/invoices/${invoiceId}`, { headers });
        expect(deleted.ok(), await deleted.text()).toBeTruthy();
      }
    }
  });

  test('preserves fixed discounts, decimal tax rounding, and cancellation state', async ({ request }) => {
    test.skip(!process.env.E2E_MUTATIONS, 'Opt-in mutation test; set E2E_MUTATIONS=1 explicitly.');
    const session = await login(request);
    const headers = authHeaders(session);
    const branchId = (await branchesFor(request, session))[0].id;
    const invoiceNumber = `E2E-FIXED-${Date.now()}`;
    let invoiceId: string | undefined;
    try {
      const created = await request.post('/api/invoices', {
        headers,
        data: {
          invoiceNumber,
          branchId,
          customerName: uniqueRunName('Fixed discount fixture'),
          issueDate: new Date().toISOString().slice(0, 10),
          dueDate: new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10),
          status: 'pending',
          items: [
            { description: 'Decimal line A', quantity: 3, rate: 19.99, amount: 59.97 },
            { description: 'Decimal line B', quantity: 1, rate: 10.03, amount: 10.03 }
          ],
          subtotal: 70,
          discountType: 'fixed',
          discountValue: 5.55,
          discountAmount: 5.55,
          taxRate: 18,
          taxAmount: 11.60,
          totalAmount: 76.05,
          paidAmount: 0,
          outstandingAmount: 76.05,
          currency: 'INR',
          isRecurring: false
        }
      });
      expect(created.status(), await created.text()).toBe(201);
      invoiceId = (await created.json()).data.id;
      const read = await request.get(`/api/invoices/${invoiceId}`, { headers });
      expect(read.ok(), await read.text()).toBeTruthy();
      const row = (await read.json()).data;
      expect(row).toEqual(expect.objectContaining({
        discountType: 'fixed', discountValue: 5.55, discountAmount: 5.55,
        taxRate: 18, taxAmount: 11.6, totalAmount: 76.05, outstandingAmount: 76.05
      }));

      const canceled = await request.patch(`/api/invoices/${invoiceId}/status`, {
        headers, data: { status: 'cancelled' }
      });
      expect(canceled.ok(), await canceled.text()).toBeTruthy();
      expect((await canceled.json()).data.status).toBe('cancelled');
    } finally {
      if (invoiceId) {
        const deleted = await request.delete(`/api/invoices/${invoiceId}`, { headers });
        expect(deleted.ok(), await deleted.text()).toBeTruthy();
      }
    }
  });

  test('rejects duplicate invoice numbers, malformed lines, and non-positive payments', async ({ request }) => {
    test.skip(!process.env.E2E_MUTATIONS, 'Opt-in mutation test; set E2E_MUTATIONS=1 explicitly.');
    const session = await login(request);
    const headers = authHeaders(session);
    const branchId = (await branchesFor(request, session))[0].id;
    const invoiceNumber = `E2E-UNIQUE-${Date.now()}`;
    const invoiceIds: string[] = [];
    const invoice = {
      invoiceNumber,
      branchId,
      customerName: uniqueRunName('Unique invoice fixture'),
      issueDate: new Date().toISOString().slice(0, 10),
      dueDate: new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10),
      status: 'pending',
      items: [{ description: 'Unique invoice line', quantity: 1, rate: 100, amount: 100 }],
      subtotal: 100, taxRate: 0, taxAmount: 0, totalAmount: 100, paidAmount: 0,
      outstandingAmount: 100, currency: 'INR', isRecurring: false
    };
    try {
      const created = await request.post('/api/invoices', { headers, data: invoice });
      expect(created.status(), await created.text()).toBe(201);
      invoiceIds.push((await created.json()).data.id);

      const duplicate = await request.post('/api/invoices', { headers, data: invoice });
      expect(duplicate.status(), await duplicate.text()).toBe(409);

      const concurrentNumber = `E2E-CONCURRENT-${Date.now()}`;
      const concurrent = await Promise.all([1, 2].map((index) => request.post('/api/invoices', {
        headers,
        data: { ...invoice, invoiceNumber: concurrentNumber, customerName: uniqueRunName(`Concurrent invoice ${index}`) }
      })));
      expect(concurrent.map((response) => response.status()).sort()).toEqual([201, 409]);
      for (const response of concurrent) if (response.status() === 201) invoiceIds.push((await response.json()).data.id);

      const missingNumber = await request.post('/api/invoices', { headers, data: { ...invoice, invoiceNumber: '' } });
      expect(missingNumber.status()).toBe(400);
      const invalidQuantity = await request.post('/api/invoices', {
        headers, data: { ...invoice, invoiceNumber: `E2E-INVALID-QTY-${Date.now()}`, items: [{ description: 'Invalid', quantity: 0, rate: 100 }] }
      });
      expect(invalidQuantity.status()).toBe(400);
      const invalidRate = await request.post('/api/invoices', {
        headers, data: { ...invoice, invoiceNumber: `E2E-INVALID-RATE-${Date.now()}`, items: [{ description: 'Invalid', quantity: 1, rate: -1 }] }
      });
      expect(invalidRate.status()).toBe(400);

      const zeroPayment = await request.post(`/api/invoices/${invoiceIds[0]}/payments`, {
        headers, data: { amount: 0, method: 'cash', paymentDate: new Date().toISOString() }
      });
      expect(zeroPayment.status()).toBe(400);
      const negativePayment = await request.post(`/api/invoices/${invoiceIds[0]}/payments`, {
        headers, data: { amount: -1, method: 'cash', paymentDate: new Date().toISOString() }
      });
      expect(negativePayment.status()).toBe(400);
    } finally {
      for (const invoiceId of invoiceIds) {
        const deleted = await request.delete(`/api/invoices/${invoiceId}`, { headers });
        expect(deleted.ok(), await deleted.text()).toBeTruthy();
      }
    }
  });
});
