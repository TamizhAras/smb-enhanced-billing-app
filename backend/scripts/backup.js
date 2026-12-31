import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'backups');
const requested = process.argv.find((arg) => arg.startsWith('--file='))?.slice('--file='.length);
const backupDirectory = path.resolve(process.env.BACKUP_DIR || root);
fs.mkdirSync(backupDirectory, { recursive: true });
const file = path.resolve(requested || path.join(backupDirectory, `backup-${new Date().toISOString().replace(/[:.]/g, '-')}.dump`));
if (!file.startsWith(backupDirectory + path.sep)) throw new Error('Backup file must remain inside BACKUP_DIR.');
const command = process.platform === 'win32' ? 'pg_dump.exe' : 'pg_dump';
const probe = spawnSync(command, ['--version'], { encoding: 'utf8' });
if (probe.error) throw new Error('pg_dump is required for PostgreSQL backups; install the PostgreSQL client tools first.');
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL is required for backups.');
const result = spawnSync(command, ['--format=custom', '--file', file, databaseUrl], { stdio: 'inherit' });
if (result.status !== 0) throw new Error(`pg_dump failed with exit code ${result.status}.`);
console.log(`Backup created: ${file}`);
