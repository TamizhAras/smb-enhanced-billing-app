import { expect, test } from '@playwright/test';
import { authHeaders, branchesFor, login, uniqueRunName } from '../fixtures/api';

test.describe('Branch mutation contracts', () => {
  test('creates, validates duplicate, updates, and deletes an isolated branch', async ({ request }) => {
    test.skip(!process.env.E2E_MUTATIONS, 'Opt-in mutation test; set E2E_MUTATIONS=1 explicitly.');
    const session = await login(request);
    const headers = authHeaders(session);
    const tenantResponse = await request.get('/api/tenants/current', { headers });
    expect(tenantResponse.ok(), await tenantResponse.text()).toBeTruthy();
    const tenant = await tenantResponse.json();
    const name = uniqueRunName('Branch fixture');
    let branchId: string | undefined;
    try {
      const created = await request.post('/api/branches', {
        headers,
        data: { name, type: 'retail', address: 'Automation address', email: `branch-${Date.now()}@example.invalid` }
      });
      expect(created.status(), await created.text()).toBe(201);
      const branch = await created.json();
      branchId = branch.id;
      expect(branch.name).toBe(name);

      const duplicateCheck = await request.post('/api/branches/check-duplicate', { headers, data: { name } });
      expect(duplicateCheck.ok()).toBeTruthy();
      expect((await duplicateCheck.json()).isDuplicate).toBeTruthy();

      const duplicateCreate = await request.post('/api/branches', { headers, data: { name } });
      expect(duplicateCreate.status()).toBe(400);

      const updated = await request.put(`/api/branches/${branchId}`, { headers, data: { name: `${name} Updated`, type: 'services' } });
      expect(updated.ok(), await updated.text()).toBeTruthy();
      expect((await updated.json()).name).toBe(`${name} Updated`);

      const branches = await branchesFor(request, session);
      expect(branches.some((candidate: any) => candidate.id === branchId && candidate.type === 'services' && (candidate.businessType ?? candidate.business_type) === tenant.business_type)).toBeTruthy();
    } finally {
      if (branchId) {
        const deleted = await request.delete(`/api/branches/${branchId}`, { headers });
        expect(deleted.ok(), await deleted.text()).toBeTruthy();
      }
    }
  });

  test('imports unique branches and reports duplicate rows without leaving fixtures', async ({ request }) => {
    test.skip(!process.env.E2E_MUTATIONS, 'Opt-in mutation test; set E2E_MUTATIONS=1 explicitly.');
    const session = await login(request);
    const headers = authHeaders(session);
    const names = [uniqueRunName('Imported branch A'), uniqueRunName('Imported branch B')];
    const createdIds: string[] = [];
    try {
      const imported = await request.post('/api/branches/import', {
        headers,
        data: { branches: [{ name: names[0], type: 'retail' }, { name: names[1], type: 'warehouse' }, { name: names[0], type: 'retail' }] }
      });
      expect(imported.ok(), await imported.text()).toBeTruthy();
      const result = await imported.json();
      expect(result.success).toBe(2);
      expect(result.failed).toBe(1);
      const branches = await branchesFor(request, session);
      for (const name of names) {
        const branch = branches.find((candidate: any) => candidate.name === name);
        expect(branch).toBeTruthy();
        createdIds.push(branch.id);
      }
    } finally {
      for (const id of createdIds) {
        const deleted = await request.delete(`/api/branches/${id}`, { headers });
        expect(deleted.ok(), await deleted.text()).toBeTruthy();
      }
    }
  });
});
