import { expect, test } from '@playwright/test';
import { getDb } from '../../backend/models/db.js';

test.describe('Organization registration rollback contract', () => {
  test('rolls back tenant, branch, and owner when a post-user failure is injected', async ({ request }) => {
    test.skip(
      !process.env.E2E_MUTATIONS || process.env.E2E_REGISTRATION_FAILURE_HOOK !== '1',
      'Requires the explicit mutation mode and development-only registration failure hook.'
    );

    const suffix = `${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
    const organizationName = `E2E rollback ${suffix}`;
    const username = `e2e_rollback_${suffix}`;
    const db = await getDb();
    try {
      const response = await request.post('/api/tenants/register', {
        headers: { 'x-e2e-registration-failure': 'after-user' },
        data: {
          organizationName,
          adminUsername: username,
          adminPassword: 'Temp12345!',
          adminEmail: `${username}@example.invalid`,
          businessType: 'general'
        }
      });
      expect(response.status(), await response.text()).toBe(500);

      const tenantRows = await db.query('SELECT id FROM tenants WHERE name = $1', [organizationName]);
      const userRows = await db.query('SELECT id FROM users WHERE username = $1', [username]);
      expect(tenantRows.rows).toHaveLength(0);
      expect(userRows.rows).toHaveLength(0);
    } finally {
      // If the hook or server configuration is wrong, remove only this exact
      // fixture name so the test remains safe to rerun.
      const tenantRows = await db.query('SELECT id FROM tenants WHERE name = $1', [organizationName]);
      for (const tenant of tenantRows.rows) {
        await db.transaction(async (connection) => {
          await connection.query('DELETE FROM users WHERE tenant_id = $1', [tenant.id]);
          await connection.query('DELETE FROM branches WHERE tenant_id = $1', [tenant.id]);
          await connection.query('DELETE FROM tenants WHERE id = $1', [tenant.id]);
        });
      }
    }
  });
});
