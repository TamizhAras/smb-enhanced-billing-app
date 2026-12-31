import { expect, test } from '@playwright/test';
import { authHeaders, branchesFor, login } from '../fixtures/api';

test.describe('Read-only performance baseline', () => {
  test('keeps concurrent branch and reporting reads healthy', async ({ request }) => {
    const session = await login(request);
    const headers = authHeaders(session);
    const branch = (await branchesFor(request, session))[0];
    const endpoints = [
      ...Array.from({ length: 5 }, () => `/api/branches/${session.user.tenantId}`),
      ...Array.from({ length: 5 }, () => `/api/analytics/pos-summary/${session.user.tenantId}?branchId=${encodeURIComponent(branch.id)}`)
    ];
    const started = performance.now();
    const results = await Promise.all(endpoints.map(async (url) => {
      const requestStarted = performance.now();
      const response = await request.get(url, { headers });
      const elapsedMs = performance.now() - requestStarted;
      return { url, status: response.status(), elapsedMs, body: await response.text() };
    }));
    const totalMs = performance.now() - started;
    for (const result of results) expect(result.status, `${result.url}: ${result.body}`).toBe(200);
    const sorted = results.map(result => result.elapsedMs).sort((left, right) => left - right);
    const p95Ms = sorted[Math.max(0, Math.ceil(sorted.length * 0.95) - 1)];
    test.info().annotations.push({
      type: 'performance-baseline',
      description: `10 concurrent read-only requests; p95=${p95Ms.toFixed(1)}ms; wall=${totalMs.toFixed(1)}ms`
    });
    // This is a smoke guard, not the release SLA/load test. A multi-second
    // response indicates an unhealthy dev service and should fail fast.
    expect(p95Ms).toBeLessThan(5000);
  });
});
