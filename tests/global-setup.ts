import { mkdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

export default async function globalSetup() {
  let commit = 'unknown';
  try {
    commit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  } catch {
    // The manifest remains useful in source archives without Git metadata.
  }
  const runId = `playwright-${new Date().toISOString().replace(/[:.]/g, '-')}`;
  const manifest = {
    runId,
    startedAt: new Date().toISOString(),
    commit,
    browserProject: 'web-chromium',
    node: process.version,
    platform: `${os.platform()} ${os.release()} ${os.arch()}`,
    apiBaseUrl: process.env.PLAYWRIGHT_API_URL || 'http://127.0.0.1:4000',
    webBaseUrl: process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:5173',
    mutationMode: process.env.E2E_MUTATIONS === '1'
  };
  const outputDirectory = path.resolve('test-results');
  const historyDirectory = path.resolve('test-results-history');
  await mkdir(outputDirectory, { recursive: true });
  await mkdir(historyDirectory, { recursive: true });
  const serialized = JSON.stringify(manifest, null, 2);
  const modeManifest = manifest.mutationMode ? 'run-manifest-mutation.json' : 'run-manifest-clean.json';
  await Promise.all([
    // Keep the conventional path pointing at the latest run for existing tooling.
    writeFile(path.join(outputDirectory, 'run-manifest.json'), serialized, 'utf8'),
    // Playwright clears its output directory before a run. Keep mode-specific and
    // run-specific evidence outside it so a mutation run cannot erase clean evidence.
    writeFile(path.join(historyDirectory, modeManifest), serialized, 'utf8'),
    writeFile(path.join(historyDirectory, `${runId}.json`), serialized, 'utf8')
  ]);
}
