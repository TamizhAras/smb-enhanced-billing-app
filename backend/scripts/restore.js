import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const backupDirectory = path.resolve(process.env.BACKUP_DIR || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'backups'));
const requested = process.argv.find((arg) => arg.startsWith('--file='))?.slice('--file='.length);
if (!requested || !process.argv.includes('--confirm-restore')) {
  throw new Error('Restore requires --file=<backup.dump> and --confirm-restore.');
}
const file = path.resolve(requested);
if (!file.startsWith(backupDirectory + path.sep)) throw new Error('Restore file must remain inside BACKUP_DIR.');
if (!fs.existsSync(file)) throw new Error(`Backup file not found: ${file}`);
const command = process.platform === 'win32' ? 'pg_restore.exe' : 'pg_restore';
const probe = spawnSync(command, ['--version'], { encoding: 'utf8' });
if (probe.error) throw new Error('pg_restore is required; install the PostgreSQL client tools first.');
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL is required for restore.');
const result = spawnSync(command, ['--clean', '--if-exists', '--no-owner', '--dbname', databaseUrl, file], { stdio: 'inherit' });
if (result.status !== 0) throw new Error(`pg_restore failed with exit code ${result.status}.`);
console.log(`Restore completed from: ${file}`);
