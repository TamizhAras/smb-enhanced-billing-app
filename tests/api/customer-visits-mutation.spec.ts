import { expect, test } from '@playwright/test';
import { authHeaders, login, uniqueRunName } from '../fixtures/api';

test.describe('Customer visit contracts', () => {
  test('creates and reads a tenant- and branch-scoped customer visit', async ({ request }) => {
    test.skip(!process.env.E2E_MUTATIONS, 'Opt-in mutation test; set E2E_MUTATIONS=1 explicitly.');
    const session = await login(request);
    const headers = authHeaders(session);
    let customerId: string | undefined;
    try {
      const created = await request.post('/api/customers', {
        headers,
        data: { name: uniqueRunName('Visit customer'), email: `visit-${Date.now()}@example.invalid`, type: 'registered' }
      });
      expect(created.status(), await created.text()).toBe(201);
      customerId = (await created.json()).data.id;

      const visit = await request.post(`/api/customers/${customerId}/visits`, {
        headers,
        data: { purpose: 'followup', notes: 'Automation visit', duration: 15, followUpRequired: true }
      });
      expect(visit.status(), await visit.text()).toBe(201);
      expect((await visit.json()).data).toEqual(expect.objectContaining({ customerId, purpose: 'followup', duration: 15, followUpRequired: true }));

      const visits = await request.get(`/api/customers/${customerId}/visits`, { headers });
      expect(visits.ok(), await visits.text()).toBeTruthy();
      expect((await visits.json()).data).toEqual(expect.arrayContaining([expect.objectContaining({ customerId, notes: 'Automation visit' })]));

      const invalid = await request.post(`/api/customers/${customerId}/visits`, { headers, data: { purpose: 'unknown' } });
      expect(invalid.status()).toBe(400);
    } finally {
      if (customerId) {
        const deleted = await request.delete(`/api/customers/${customerId}`, { headers });
        expect(deleted.ok(), await deleted.text()).toBeTruthy();
      }
    }
  });
});
