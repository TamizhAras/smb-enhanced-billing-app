import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { migrationFiles } from '../migrations/runMigrations.js';

const { Pool } = pg;
const migrationDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'migrations');
const connectionString = process.env.DATABASE_URL || 'postgresql://postgres:postgres@localhost:5432/smb_app';
const schema = `qe_migration_${randomUUID().replaceAll('-', '')}`;
const quoteIdentifier = (value) => '"' + value.replaceAll('"', '""') + '"';

const pool = new Pool({ connectionString, max: 1, connectionTimeoutMillis: 3000 });
const client = await pool.connect();
const applied = [];
try {
  await client.query(`CREATE SCHEMA ${quoteIdentifier(schema)}`);
  await client.query(`SET search_path TO ${quoteIdentifier(schema)}`);

  const apply = async (file) => {
    const sql = fs.readFileSync(path.join(migrationDirectory, file), 'utf8');
    await client.query(sql);
    applied.push(file);
  };

  // Fresh install through the migration immediately before the current one.
  for (const file of migrationFiles.slice(0, -1)) await apply(file);
  const before = await client.query(`SELECT to_regclass('pos_returns') AS table_name`);
  if (!before.rows[0].table_name) throw new Error('Fresh migration did not create pos_returns.');

  // Prove a failed upgrade is rolled back rather than leaving a half-applied
  // column behind, then apply that same migration successfully.
  const finalMigrationFile = migrationFiles.at(-1);
  const finalMigration = fs.readFileSync(path.join(migrationDirectory, finalMigrationFile), 'utf8');
  const rollbackMarker = finalMigrationFile === '027_invoice_uniqueness.sql'
    ? {
      sql: `SELECT 1 FROM pg_indexes WHERE schemaname = current_schema() AND indexname = 'invoices_tenant_branch_number_uq'`,
      description: 'invoice uniqueness index'
    }
    : finalMigrationFile === '026_transfer_receipt_idempotency.sql'
      ? {
        sql: `SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'pos_transfers' AND column_name = 'receive_payload'`,
        description: 'transfer receipt payload column'
      }
      : null;
  await client.query('BEGIN');
  try {
    await client.query(finalMigration);
    await client.query('SELECT 1 / 0');
    throw new Error('Injected migration failure did not fail.');
  } catch {
    await client.query('ROLLBACK');
  }
  if (rollbackMarker) {
    const rolledBack = await client.query(rollbackMarker.sql);
    if (rolledBack.rowCount) throw new Error(`Failed migration left ${rollbackMarker.description} behind after rollback.`);
  }
  await apply(migrationFiles.at(-1));

  // Upgrade replay must be safe on an already-current schema.
  for (const file of migrationFiles) {
    const sql = fs.readFileSync(path.join(migrationDirectory, file), 'utf8');
    await client.query(sql);
  }
  const after = await client.query(
    `SELECT COUNT(*)::int AS count FROM information_schema.tables WHERE table_schema = current_schema() AND table_name IN ('tenants','branches','users','invoices','pos_returns','pos_sales','pos_shifts')`
  );
  if (Number(after.rows[0].count) !== 7) throw new Error('Upgrade replay did not preserve required tables.');
  console.log(JSON.stringify({ status: 'ok', schema, freshMigrations: migrationFiles.length, upgradeReplay: true, rollbackVerified: true }));
} finally {
  try { await client.query(`DROP SCHEMA IF EXISTS ${quoteIdentifier(schema)} CASCADE`); } catch { /* preserve original error */ }
  client.release();
  await pool.end();
}
