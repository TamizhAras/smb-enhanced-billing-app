import { expect, type APIRequestContext } from '@playwright/test';
import { getDb } from '../../backend/models/db.js';

type BusinessType = 'textile' | 'grocery' | 'services' | 'general';

export type IsolatedTenantFixture = {
  tenantId: string;
  ownerId: string;
  ownerUsername: string;
  ownerPassword: string;
  businessType: BusinessType;
  branches: Array<{ id: string; name: string; businessType?: string }>;
  manager: { id: string; username: string; password: string; branchId: string };
  cashier: { id: string; username: string; password: string; branchId: string };
  catalogProductId: string;
  inventoryItemIds: string[];
  cleanup: () => Promise<void>;
};

type FactoryOptions = {
  businessType?: BusinessType;
  prefix?: string;
};

function uniqueSuffix() {
  return `${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
}

/**
 * Creates a fully isolated organization fixture for multi-tenant and
 * branch-security tests. The returned cleanup only removes IDs created by
 * this factory; it never touches the shared development tenant.
 */
export async function createIsolatedTenant(
  request: APIRequestContext,
  options: FactoryOptions = {}
): Promise<IsolatedTenantFixture> {
  const suffix = uniqueSuffix();
  const businessType = options.businessType || 'general';
  const prefix = options.prefix || 'E2E fixture';
  const ownerUsername = `e2e_owner_${suffix}`;
  const ownerPassword = 'Temp12345!';
  const organizationName = `${prefix} ${businessType} ${suffix}`;
  const createdUserIds: string[] = [];
  const createdInventoryIds: string[] = [];
  let tenantId: string | undefined;
  let ownerId: string | undefined;
  let catalogProductId: string | undefined;
  let ownerToken: string | undefined;
  let cleaned = false;

  const cleanup = async () => {
    if (cleaned) return;
    cleaned = true;
    const headers = ownerToken ? { Authorization: `Bearer ${ownerToken}` } : undefined;

    if (headers) {
      for (const itemId of createdInventoryIds.reverse()) {
        const response = await request.delete(`/api/inventory/${itemId}`, { headers });
        if (![200, 204, 404].includes(response.status())) {
          throw new Error(`Fixture inventory cleanup failed: ${response.status()} ${await response.text()}`);
        }
      }
      if (catalogProductId) {
        const response = await request.delete(`/api/catalog/products/${catalogProductId}`, { headers });
        if (![200, 404].includes(response.status())) {
          throw new Error(`Fixture catalog cleanup failed: ${response.status()} ${await response.text()}`);
        }
      }
      for (const userId of createdUserIds.filter((id) => id !== ownerId).reverse()) {
        const response = await request.delete(`/api/users/${userId}`, { headers });
        if (![200, 404].includes(response.status())) {
          throw new Error(`Fixture user cleanup failed: ${response.status()} ${await response.text()}`);
        }
      }
    }

    if (tenantId) {
      const db = await getDb();
      await db.transaction(async (connection) => {
        // The API-owned records above are removed first. These scoped deletes
        // remove only the registration owner, branches, and tenant created by
        // this fixture and deliberately do not use a broad database reset.
        await connection.query('DELETE FROM users WHERE tenant_id = $1', [tenantId]);
        await connection.query('DELETE FROM branches WHERE tenant_id = $1', [tenantId]);
        await connection.query('DELETE FROM tenants WHERE id = $1', [tenantId]);
      });
    }
  };

  try {
    const registration = await request.post('/api/tenants/register', {
      data: {
        organizationName,
        adminUsername: ownerUsername,
        adminPassword: ownerPassword,
        adminEmail: `${ownerUsername}@example.invalid`,
        businessType
      }
    });
    expect(registration.status(), await registration.text()).toBe(201);
    const registered = await registration.json();
    tenantId = registered.tenant.id;
    ownerId = registered.user.id;
    createdUserIds.push(registered.user.id);

    const ownerLogin = await request.post('/api/auth/login', {
      data: { username: ownerUsername, password: ownerPassword }
    });
    expect(ownerLogin.ok(), await ownerLogin.text()).toBeTruthy();
    const ownerSession = await ownerLogin.json();
    ownerToken = ownerSession.token;
    const headers = { Authorization: `Bearer ${ownerToken}` };

    const branchIds = [registered.branch.id];
    for (const branchName of ['Branch A', 'Branch B']) {
      const response = await request.post('/api/branches', {
        headers,
        data: { name: `${branchName} ${suffix}`, type: 'retail' }
      });
      expect(response.status(), await response.text()).toBe(201);
      const branch = await response.json();
      branchIds.push(branch.id);
    }

    const managerPassword = 'Manager12345!';
    const managerUsername = `e2e_manager_${suffix}`;
    const managerResponse = await request.post('/api/users', {
      headers,
      data: {
        username: managerUsername,
        name: `${prefix} manager`,
        email: `${managerUsername}@example.invalid`,
        password: managerPassword,
        role: 'manager',
        branchId: branchIds[1]
      }
    });
    expect(managerResponse.status(), await managerResponse.text()).toBe(201);
    const manager = await managerResponse.json();
    createdUserIds.push(manager.id);

    const cashierPassword = 'Cashier12345!';
    const cashierUsername = `e2e_cashier_${suffix}`;
    const cashierResponse = await request.post('/api/users', {
      headers,
      data: {
        username: cashierUsername,
        name: `${prefix} cashier`,
        email: `${cashierUsername}@example.invalid`,
        password: cashierPassword,
        role: 'cashier',
        branchId: branchIds[2]
      }
    });
    expect(cashierResponse.status(), await cashierResponse.text()).toBe(201);
    const cashier = await cashierResponse.json();
    createdUserIds.push(cashier.id);

    const productResponse = await request.post('/api/catalog/products', {
      headers,
      data: {
        name: `${organizationName} product`,
        kind: 'counted',
        items: [{ label: '', unit: 'piece', barcode: `E2E-${suffix}`, defaultPriceMinor: 1250 }]
      }
    });
    expect(productResponse.status(), await productResponse.text()).toBe(201);
    catalogProductId = (await productResponse.json()).id;

    for (const [index, branchId] of branchIds.entries()) {
      const inventoryResponse = await request.post('/api/inventory', {
        headers,
        data: {
          name: `${organizationName} stock ${index + 1}`,
          sku: `E2E-${suffix}-${index}`,
          category: businessType,
          quantity: 10,
          min_stock_level: 2,
          cost_price: 5,
          selling_price: 12.5,
          branch_id: branchId
        }
      });
      expect(inventoryResponse.status(), await inventoryResponse.text()).toBe(201);
      createdInventoryIds.push((await inventoryResponse.json()).id);
    }

    const branchResponse = await request.get(`/api/branches/${tenantId}`, { headers });
    expect(branchResponse.ok(), await branchResponse.text()).toBeTruthy();
    const branches = await branchResponse.json();
    const fixtureTenantId = tenantId;
    const fixtureProductId = catalogProductId;
    if (!fixtureTenantId || !fixtureProductId) throw new Error('Fixture registration did not produce required IDs');

    return {
      tenantId: fixtureTenantId,
      ownerId: registered.user.id,
      ownerUsername,
      ownerPassword,
      businessType,
      branches: branches.filter((branch: any) => branchIds.includes(branch.id)),
      manager: { id: manager.id, username: managerUsername, password: managerPassword, branchId: branchIds[1] },
      cashier: { id: cashier.id, username: cashierUsername, password: cashierPassword, branchId: branchIds[2] },
      catalogProductId: fixtureProductId,
      inventoryItemIds: [...createdInventoryIds],
      cleanup
    };
  } catch (error) {
    await cleanup();
    throw error;
  }
}
