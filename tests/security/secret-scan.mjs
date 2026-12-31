import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const configuredPaths = process.env.SECRET_SCAN_PATHS
  ? process.env.SECRET_SCAN_PATHS.split(',').map((value) => value.trim()).filter(Boolean)
  : ['dist', 'backend', 'src'];

const highConfidencePatterns = [
  /-----BEGIN (?:RSA|EC|OPENSSH|DSA|PRIVATE) KEY-----/g,
  /AKIA[0-9A-Z]{16}/g,
  /AIza[0-9A-Za-z_-]{35}/g,
  /sk-(?:proj-|live_|test_)?[A-Za-z0-9_-]{20,}/g,
];

const ignoredDirectoryNames = new Set([
  '.git',
  'node_modules',
  'playwright-report',
  'test-results',
  'test-results-history',
]);
const ignoredEnvironmentFiles = /^(?:\.env|\.env\..+)$/;

const findings = [];
let filesScanned = 0;
let missingTargets = 0;
let environmentFilesSkipped = 0;

function scanFile(filePath, displayPath) {
  let contents;
  try {
    const buffer = fs.readFileSync(filePath);
    if (buffer.includes(0)) return;
    contents = buffer.toString('utf8');
  } catch {
    return;
  }

  filesScanned += 1;
  const matches = new Set();
  for (const pattern of highConfidencePatterns) {
    pattern.lastIndex = 0;
    for (const match of contents.matchAll(pattern)) matches.add(match[0]);
  }
  for (const match of matches) {
    findings.push({ file: displayPath, match: match.slice(0, 96) });
  }
}

function walk(targetPath, displayRoot) {
  const stats = fs.statSync(targetPath);
  if (stats.isFile()) {
    scanFile(targetPath, displayRoot);
    return;
  }

  for (const entry of fs.readdirSync(targetPath, { withFileTypes: true })) {
    if (entry.isDirectory() && ignoredDirectoryNames.has(entry.name)) continue;
    if (entry.isFile() && ignoredEnvironmentFiles.test(entry.name)) {
      environmentFilesSkipped += 1;
      continue;
    }
    const childPath = path.join(targetPath, entry.name);
    walk(childPath, path.join(displayRoot, entry.name));
  }
}

for (const configuredPath of configuredPaths) {
  const targetPath = path.resolve(repoRoot, configuredPath);
  if (!fs.existsSync(targetPath)) {
    missingTargets += 1;
    console.warn(`Secret scan target is missing: ${configuredPath}`);
    continue;
  }
  walk(targetPath, configuredPath);
}

console.log(`Secret scan scanned ${filesScanned} text files across ${configuredPaths.length} target(s).`);
if (missingTargets) console.warn(`Secret scan skipped ${missingTargets} missing target(s).`);
if (environmentFilesSkipped) {
  console.warn(`Secret scan skipped ${environmentFilesSkipped} local environment file(s); runtime secrets must be rotated and never committed or bundled.`);
}

if (findings.length) {
  console.error(`Potential high-confidence secret(s) found: ${findings.length}`);
  for (const finding of findings) console.error(`- ${finding.file}: ${finding.match}`);
  process.exitCode = 1;
} else {
  console.log('Secret scan passed: no high-confidence credential patterns found.');
}
