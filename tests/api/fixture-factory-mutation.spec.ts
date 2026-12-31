import { expect, test } from '@playwright/test';
import { createIsolatedTenant } from '../fixtures/tenantFactory';

test.describe('Isolated multi-tenant fixture orchestration', () => {
  test('seeds independent tenants, branches, roles, catalog, and stock with scoped cleanup', async ({ request }) => {
    test.skip(!process.env.E2E_MUTATIONS, 'Opt-in mutation test; set E2E_MUTATIONS=1 explicitly.');
    let textile: Awaited<ReturnType<typeof createIsolatedTenant>> | undefined;
    let grocery: Awaited<ReturnType<typeof createIsolatedTenant>> | undefined;
    try {
      textile = await createIsolatedTenant(request, { businessType: 'textile', prefix: 'Factory textile' });
      grocery = await createIsolatedTenant(request, { businessType: 'grocery', prefix: 'Factory grocery' });

      for (const fixture of [textile, grocery]) {
        expect(fixture.branches).toHaveLength(3);
        expect(fixture.branches.every((branch) => branch.businessType === fixture.businessType)).toBeTruthy();
        expect(fixture.inventoryItemIds).toHaveLength(3);
        expect(fixture.catalogProductId).toEqual(expect.any(String));

        const ownerLogin = await request.post('/api/auth/login', {
          data: { username: fixture.ownerUsername, password: fixture.ownerPassword }
        });
        expect(ownerLogin.ok(), await ownerLogin.text()).toBeTruthy();
        const ownerSession = await ownerLogin.json();
        const ownerHeaders = { Authorization: `Bearer ${ownerSession.token}` };

        const catalog = await request.get(`/api/catalog?branchId=${fixture.branches[0].id}`, { headers: ownerHeaders });
        expect(catalog.ok(), await catalog.text()).toBeTruthy();
        expect((await catalog.json()).some((item: any) => item.productId === fixture.catalogProductId)).toBeTruthy();

        const managerLogin = await request.post('/api/auth/login', {
          data: { username: fixture.manager.username, password: fixture.manager.password }
        });
        expect(managerLogin.ok(), await managerLogin.text()).toBeTruthy();
        const managerSession = await managerLogin.json();
        const managerHeaders = { Authorization: `Bearer ${managerSession.token}` };
        const assignedInventory = await request.get(`/api/inventory?branch=${fixture.manager.branchId}`, { headers: managerHeaders });
        expect(assignedInventory.ok(), await assignedInventory.text()).toBeTruthy();
        expect((await assignedInventory.json()).length).toBeGreaterThan(0);

        const otherBranch = fixture.branches.find((branch) => branch.id !== fixture.manager.branchId)!;
        const foreignBranchInventory = await request.get(`/api/inventory?branch=${otherBranch.id}`, { headers: managerHeaders });
        expect(foreignBranchInventory.status()).toBe(403);
      }

      const textileOwner = await request.post('/api/auth/login', {
        data: { username: textile.ownerUsername, password: textile.ownerPassword }
      });
      expect(textileOwner.ok()).toBeTruthy();
      const textileHeaders = { Authorization: `Bearer ${(await textileOwner.json()).token}` };
      const crossTenantBranches = await request.get(`/api/branches/${grocery.tenantId}`, { headers: textileHeaders });
      expect(crossTenantBranches.status()).toBe(403);
    } finally {
      if (grocery) await grocery.cleanup();
      if (textile) await textile.cleanup();
    }
  });
});
