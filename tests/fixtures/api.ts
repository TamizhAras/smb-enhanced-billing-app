import { expect, type APIRequestContext } from '@playwright/test';

export type AuthSession = {
  token: string;
  refreshToken?: string;
  expiresIn?: string;
  user: { id?: string; tenantId: string; branchId?: string; role?: string };
};

export const e2eCredentials = {
  username: process.env.E2E_USERNAME || 'admin',
  password: process.env.E2E_PASSWORD || 'admin123'
};

export async function login(request: APIRequestContext): Promise<AuthSession> {
  const response = await request.post('/api/auth/login', { data: e2eCredentials });
  expect(response.ok()).toBeTruthy();
  return response.json();
}

export function authHeaders(session: AuthSession) {
  return { Authorization: `Bearer ${session.token}` };
}

export async function branchesFor(request: APIRequestContext, session: AuthSession) {
  const response = await request.get(`/api/branches/${session.user.tenantId}`, { headers: authHeaders(session) });
  expect(response.ok()).toBeTruthy();
  const branches = await response.json();
  return branches.sort((left: any, right: any) => {
    const leftCreated = new Date(left.created_at || left.createdAt || 0).getTime();
    const rightCreated = new Date(right.created_at || right.createdAt || 0).getTime();
    return leftCreated - rightCreated || String(left.name).localeCompare(String(right.name));
  });
}

export function uniqueRunName(prefix: string) {
  return `${prefix} ${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
}
