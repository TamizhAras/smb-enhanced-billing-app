import { expect, test } from '@playwright/test';
import { createHmac } from 'node:crypto';
import { getDb } from '../../backend/models/db.js';

function expiredJwt() {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const header = encode({ alg: 'HS256', typ: 'JWT' });
  const payload = encode({ id: 'expired-test', tenantId: '00000000-0000-0000-0000-000000000000', role: 'owner', exp: Math.floor(Date.now() / 1000) - 60 });
  const body = `${header}.${payload}`;
  const signature = createHmac('sha256', process.env.JWT_SECRET || 'devsecret').update(body).digest('base64url');
  return `${body}.${signature}`;
}

test.describe('Authentication and organization registration boundaries', () => {
  test('rejects invalid credentials without revealing account details', async ({ request }) => {
    const response = await request.post('/api/auth/login', {
      data: { username: `missing-user-${Date.now()}`, password: 'wrong-password' }
    });
    expect(response.status()).toBe(401);
    expect(await response.json()).toEqual({ error: 'Invalid credentials' });
  });

  test('rate-limits repeated invalid login attempts by username and client', async ({ request }) => {
    const username = `rate-limit-user-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const response = await request.post('/api/auth/login', {
        data: { username, password: 'wrong-password' }
      });
      expect(response.status()).toBe(401);
      expect(await response.json()).toEqual({ error: 'Invalid credentials' });
    }

    const blocked = await request.post('/api/auth/login', {
      data: { username, password: 'wrong-password' }
    });
    expect(blocked.status()).toBe(429);
    expect(Number(blocked.headers()['retry-after'])).toBeGreaterThan(0);
    expect(await blocked.json()).toEqual({ error: 'Too many login attempts. Try again later.' });
  });

  test('validates public organization registration before creating anything', async ({ request }) => {
    const missing = await request.post('/api/tenants/register', { data: { organizationName: 'Incomplete' } });
    expect(missing.status()).toBe(400);

    const shortPassword = await request.post('/api/tenants/register', {
      data: { organizationName: 'Invalid Password', adminUsername: `invalid-${Date.now()}`, adminPassword: '12345' }
    });
    expect(shortPassword.status()).toBe(400);

    const invalidBusinessType = await request.post('/api/tenants/register', {
      data: {
        organizationName: 'Invalid Business Type',
        adminUsername: `invalid-type-${Date.now()}`,
        adminPassword: 'valid-password',
        businessType: 'unsupported'
      }
    });
    expect(invalidBusinessType.status()).toBe(400);
  });

  test('registers each supported business type with an inherited default branch', async ({ request }) => {
    test.skip(!process.env.E2E_MUTATIONS, 'Opt-in mutation test; set E2E_MUTATIONS=1 explicitly.');
    const businessTypes = ['textile', 'grocery', 'services', 'general'];
    const created: Array<{ tenantId: string; branchId: string; userId: string }> = [];
    try {
      for (const businessType of businessTypes) {
        const suffix = `${Date.now()}-${businessType}-${Math.random().toString(16).slice(2, 8)}`;
        const response = await request.post('/api/tenants/register', {
          data: {
            organizationName: `E2E ${businessType} organization ${suffix}`,
            adminUsername: `e2e_org_${suffix}`,
            adminPassword: 'Temp12345!',
            adminEmail: `e2e-${suffix}@example.invalid`,
            businessType
          }
        });
        expect(response.status(), await response.text()).toBe(201);
        const body = await response.json();
        expect(body.tenant).toEqual(expect.objectContaining({ businessType }));
        expect(body.branch).toEqual(expect.objectContaining({ businessType }));
        expect(body.user.role).toBe('owner');
        created.push({ tenantId: body.tenant.id, branchId: body.branch.id, userId: body.user.id });

        const loginResponse = await request.post('/api/auth/login', {
          data: { username: `e2e_org_${suffix}`, password: 'Temp12345!' }
        });
        expect(loginResponse.ok(), await loginResponse.text()).toBeTruthy();
        expect((await loginResponse.json()).user.tenantId).toBe(body.tenant.id);
      }
    } finally {
      const db = await getDb();
      for (const fixture of created.reverse()) {
        await db.transaction(async (connection) => {
          await connection.query('DELETE FROM users WHERE id = $1 AND tenant_id = $2', [fixture.userId, fixture.tenantId]);
          await connection.query('DELETE FROM branches WHERE id = $1 AND tenant_id = $2', [fixture.branchId, fixture.tenantId]);
          await connection.query('DELETE FROM tenants WHERE id = $1', [fixture.tenantId]);
        });
      }
    }
  });

  test('rejects malformed and truncated bearer credentials', async ({ request }) => {
    const protectedPaths = ['/api/tenants/current', '/api/invoices', '/api/analytics/pos-summary/not-a-tenant'];
    for (const authorization of ['Bearer', 'Bearer truncated.token', 'Basic admin:admin', 'Bearer a.b.c']) {
      for (const path of protectedPaths) {
        const response = await request.get(path, { headers: { Authorization: authorization } });
        expect([401, 403], `${authorization} ${path}`).toContain(response.status());
      }
    }
  });

  test('does not accept a valid token after its signature has been altered', async ({ request }) => {
    const loginResponse = await request.post('/api/auth/login', {
      data: { username: process.env.E2E_USERNAME || 'admin', password: process.env.E2E_PASSWORD || 'admin123' }
    });
    expect(loginResponse.ok()).toBeTruthy();
    const { token } = await loginResponse.json();
    const altered = `${token.slice(0, -1)}${token.endsWith('a') ? 'b' : 'a'}`;
    const response = await request.get('/api/tenants/current', {
      headers: { Authorization: `Bearer ${altered}` }
    });
    expect(response.status()).toBe(403);
  });

  test('rejects a correctly signed but expired authentication token', async ({ request }) => {
    const response = await request.get('/api/tenants/current', {
      headers: { Authorization: `Bearer ${expiredJwt()}` }
    });
    expect(response.status()).toBe(403);
  });

  test('issues refresh tokens and rotates the access session safely', async ({ request }) => {
    const loginResponse = await request.post('/api/auth/login', {
      data: { username: process.env.E2E_USERNAME || 'admin', password: process.env.E2E_PASSWORD || 'admin123' }
    });
    expect(loginResponse.ok(), await loginResponse.text()).toBeTruthy();
    const login = await loginResponse.json();
    expect(login.refreshToken).toEqual(expect.any(String));
    expect(login.expiresIn).toEqual(expect.any(String));

    const refreshResponse = await request.post('/api/auth/refresh', {
      data: { refreshToken: login.refreshToken }
    });
    expect(refreshResponse.ok(), await refreshResponse.text()).toBeTruthy();
    const refreshed = await refreshResponse.json();
    expect(refreshed.token).toEqual(expect.any(String));
    expect(refreshed.refreshToken).toEqual(expect.any(String));
    expect(refreshed.user).toEqual(expect.objectContaining({ id: login.user.id, tenantId: login.user.tenantId }));

    const protectedResponse = await request.get('/api/tenants/current', {
      headers: { Authorization: `Bearer ${refreshed.token}` }
    });
    expect(protectedResponse.status()).toBe(200);

    const refreshAsAccess = await request.get('/api/tenants/current', {
      headers: { Authorization: `Bearer ${login.refreshToken}` }
    });
    expect(refreshAsAccess.status()).toBe(403);
  });

  test('rejects missing, malformed, and tampered refresh tokens', async ({ request }) => {
    for (const refreshToken of [undefined, '', 'not-a-jwt', 'a.b.c']) {
      const response = await request.post('/api/auth/refresh', { data: refreshToken === undefined ? {} : { refreshToken } });
      expect([401, 403], `${refreshToken}`).toContain(response.status());
    }

    const loginResponse = await request.post('/api/auth/login', {
      data: { username: process.env.E2E_USERNAME || 'admin', password: process.env.E2E_PASSWORD || 'admin123' }
    });
    expect(loginResponse.ok()).toBeTruthy();
    const { refreshToken } = await loginResponse.json();
    const altered = `${refreshToken.slice(0, -1)}${refreshToken.endsWith('a') ? 'b' : 'a'}`;
    const response = await request.post('/api/auth/refresh', { data: { refreshToken: altered } });
    expect(response.status()).toBe(403);
  });
});
