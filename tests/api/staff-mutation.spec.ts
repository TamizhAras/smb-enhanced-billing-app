import { expect, test } from '@playwright/test';
import { authHeaders, branchesFor, login, uniqueRunName } from '../fixtures/api';

test.describe('Staff lifecycle and tenant security', () => {
  test('creates, lists, updates, and deletes an isolated staff user without trusting tenant input', async ({ request }) => {
    test.skip(!process.env.E2E_MUTATIONS, 'Opt-in mutation test; set E2E_MUTATIONS=1 explicitly.');
    const session = await login(request);
    const headers = authHeaders(session);
    const branch = (await branchesFor(request, session))[0];
    const username = `e2e_staff_${Date.now()}`;
    let userId: string | undefined;
    try {
      const created = await request.post('/api/users', {
        headers,
        data: {
          tenantId: 'foreign-tenant-input', branchId: branch.id, username,
          name: uniqueRunName('Staff fixture'), email: `${username}@example.invalid`, password: 'Temp12345!', role: 'staff'
        }
      });
      expect(created.status(), await created.text()).toBe(201);
      const createdUser = await created.json();
      userId = createdUser.id;
      expect(createdUser.tenantId).toBe(session.user.tenantId);
      expect(createdUser.branchId).toBe(branch.id);

      const listed = await request.get(`/api/users/${session.user.tenantId}`, { headers });
      expect(listed.ok()).toBeTruthy();
      expect((await listed.json()).some((candidate: any) => candidate.id === userId)).toBeTruthy();

      const updated = await request.put(`/api/users/${userId}`, { headers, data: { name: 'Updated automation staff', role: 'cashier' } });
      expect(updated.ok(), await updated.text()).toBeTruthy();
      expect((await updated.json()).role).toBe('cashier');
      expect((await request.put(`/api/users/${userId}`, { headers, data: { status: 'suspended' } })).status()).toBe(400);

      const staffLogin = await request.post('/api/auth/login', { data: { username, password: 'Temp12345!' } });
      expect(staffLogin.ok()).toBeTruthy();
      const staffSession = await staffLogin.json();
      expect(staffSession.refreshToken).toEqual(expect.any(String));

      const inactive = await request.put(`/api/users/${userId}`, { headers, data: { status: 'inactive' } });
      expect(inactive.ok(), await inactive.text()).toBeTruthy();
      expect((await inactive.json()).status).toBe('inactive');
      const inactiveLogin = await request.post('/api/auth/login', { data: { username, password: 'Temp12345!' } });
      expect(inactiveLogin.status()).toBe(401);
      const inactiveRefresh = await request.post('/api/auth/refresh', { data: { refreshToken: staffSession.refreshToken } });
      expect(inactiveRefresh.status()).toBe(401);
      const reactivated = await request.put(`/api/users/${userId}`, { headers, data: { status: 'active' } });
      expect(reactivated.ok(), await reactivated.text()).toBeTruthy();
      expect((await reactivated.json()).status).toBe('active');

      const managerLogin = await request.post('/api/auth/login', { data: { username: 'manager1', password: 'manager123' } });
      expect(managerLogin.ok()).toBeTruthy();
      const manager = await managerLogin.json();
      expect((await request.put(`/api/users/${userId}`, { headers: authHeaders(manager), data: { role: 'manager' } })).status()).toBe(403);
      expect((await request.get('/api/users/foreign-tenant-input', { headers })).status()).toBe(403);
    } finally {
      if (userId) {
        const deleted = await request.delete(`/api/users/${userId}`, { headers });
        expect(deleted.ok(), await deleted.text()).toBeTruthy();
      }
    }
  });
});
