import http from 'k6/http';
import { check } from 'k6';

const apiBase = (__ENV.LOAD_API_URL || 'http://127.0.0.1:4000/api').replace(/\/$/, '');
const username = __ENV.E2E_USERNAME || 'admin';
const password = __ENV.E2E_PASSWORD || 'admin123';
const configuredUsers = __ENV.LOAD_USERS_JSON ? JSON.parse(__ENV.LOAD_USERS_JSON) : [{ username, password }];
const vus = Number(__ENV.LOAD_VUS || 20);
const duration = __ENV.LOAD_DURATION || '30s';
const p95 = Number(__ENV.LOAD_P95_MS || 5000);

export const options = {
  vus,
  duration,
  thresholds: {
    http_req_failed: ['rate==0'],
    http_req_duration: [`p(95)<${p95}`]
  }
};

export function setup() {
  if (!Array.isArray(configuredUsers) || configuredUsers.length === 0) {
    throw new Error('LOAD_USERS_JSON must be a non-empty JSON array of {username,password} objects.');
  }
  return configuredUsers.map((credentials) => {
    if (!credentials || !credentials.username || !credentials.password) {
      throw new Error('Every LOAD_USERS_JSON entry requires username and password.');
    }
    const login = http.post(`${apiBase}/auth/login`, JSON.stringify({
      username: credentials.username, password: credentials.password
    }), { headers: { 'Content-Type': 'application/json' } });
    check(login, { 'load login succeeds': (response) => response.status === 200 });
    if (login.status !== 200) throw new Error(`Load login failed for ${credentials.username} with ${login.status}`);
    const session = JSON.parse(login.body);
    const headers = { Authorization: `Bearer ${session.token}` };
    const branches = http.get(`${apiBase}/branches/${session.user.tenantId}`, { headers });
    check(branches, { 'load branch read succeeds': (response) => response.status === 200 });
    if (branches.status !== 200) throw new Error(`Load branch read failed for ${credentials.username} with ${branches.status}`);
    const rows = JSON.parse(branches.body);
    if (!rows.length) throw new Error(`k6 load requires at least one branch for ${credentials.username}.`);
    return { headers, tenantId: session.user.tenantId, branches: rows.map((row) => row.id) };
  });
}

export default function (data) {
  const session = data[(__VU - 1) % data.length];
  const branchId = session.branches[(__ITER + __VU - 1) % session.branches.length];
  const requests = [
    http.get(`${apiBase}/branches/${session.tenantId}`, { headers: session.headers }),
    http.get(`${apiBase}/analytics/pos-summary/${session.tenantId}`, { headers: session.headers }),
    http.get(`${apiBase}/analytics/pos-summary/${session.tenantId}?branchId=${encodeURIComponent(branchId)}`, { headers: session.headers }),
    http.get(`${apiBase}/invoices/branch/${branchId}`, { headers: session.headers })
  ];
  requests.forEach((response) => check(response, { 'read-only endpoint returns 200': (item) => item.status === 200 }));
}
