const apiBase = (process.env.LOAD_API_URL || 'http://127.0.0.1:4000/api').replace(/\/$/, '');
const username = process.env.E2E_USERNAME || 'admin';
const password = process.env.E2E_PASSWORD || 'admin123';
const concurrency = Number(process.env.LOAD_CONCURRENCY || 20);
const iterations = Number(process.env.LOAD_ITERATIONS || 5);
const thresholdMs = Number(process.env.LOAD_P95_MS || 5000);

if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 500 ||
    !Number.isInteger(iterations) || iterations < 1 || iterations > 100) {
  throw new Error('LOAD_CONCURRENCY must be 1-500 and LOAD_ITERATIONS must be 1-100.');
}

async function requestJson(url, options = {}) {
  const started = performance.now();
  const response = await fetch(url, options);
  const body = await response.text();
  return { status: response.status, elapsedMs: performance.now() - started, url, body };
}

const login = await requestJson(`${apiBase}/auth/login`, {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ username, password })
});
if (login.status !== 200) throw new Error(`Load harness login failed: ${login.status}`);
const session = JSON.parse(login.body);
const headers = { authorization: `Bearer ${session.token}` };
const branches = await requestJson(`${apiBase}/branches/${session.user.tenantId}`, { headers });
if (branches.status !== 200) throw new Error(`Load harness branch read failed: ${branches.status}`);
const branchRows = JSON.parse(branches.body);
if (!branchRows.length) throw new Error('Load harness requires at least one branch.');

const urls = [
  `${apiBase}/branches/${session.user.tenantId}`,
  `${apiBase}/analytics/pos-summary/${session.user.tenantId}`,
  `${apiBase}/analytics/pos-summary/${session.user.tenantId}?branchId=${encodeURIComponent(branchRows[0].id)}`,
  `${apiBase}/invoices/branch/${branchRows[0].id}`
];
const results = [];
for (let iteration = 0; iteration < iterations; iteration++) {
  const batch = Array.from({ length: concurrency }, (_, index) => requestJson(urls[index % urls.length], { headers }));
  results.push(...await Promise.all(batch));
}

const failures = results.filter((result) => result.status !== 200);
const sorted = results.map((result) => result.elapsedMs).sort((a, b) => a - b);
const p95 = sorted[Math.max(0, Math.ceil(sorted.length * 0.95) - 1)];
const summary = {
  apiBase, concurrency, iterations, requests: results.length,
  failures: failures.length, p95Ms: Number(p95.toFixed(1)),
  maxMs: Number(Math.max(...sorted).toFixed(1)), thresholdMs
};
console.log(JSON.stringify(summary, null, 2));
if (failures.length) {
  console.error(failures.slice(0, 3).map((failure) => `${failure.status} ${failure.url}`).join('\n'));
  process.exitCode = 1;
} else if (p95 > thresholdMs) {
  console.error(`p95 ${p95.toFixed(1)}ms exceeded ${thresholdMs}ms.`);
  process.exitCode = 1;
}
