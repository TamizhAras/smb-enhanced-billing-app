import { runMigrations } from '../migrations/runMigrations.js';
import { closeDb, getDb } from '../models/db.js';

const requiredTables = [
  'tenants', 'branches', 'users', 'invoices', 'payments', 'inventory',
  'catalog_products', 'catalog_items', 'pos_registers', 'pos_sales',
  'pos_returns', 'pos_shifts', 'pos_branch_settings', 'customer_visits',
  'staff_directory', 'workspace_tasks', 'workspace_feedback', 'message_deliveries'
];

try {
  const result = await runMigrations(false);
  if (result.errors.length) {
    throw new Error(`Migration errors: ${result.errors.map((entry) => `${entry.file}: ${entry.message}`).join('; ')}`);
  }
  const db = getDb();
  const missing = [];
  for (const table of requiredTables) {
    const check = await db.query('SELECT to_regclass($1) AS name', [`public.${table}`]);
    if (!check.rows[0]?.name) missing.push(table);
  }
  if (missing.length) throw new Error(`Required tables are missing: ${missing.join(', ')}`);
  console.log(JSON.stringify({ status: 'ok', migrations: result.applied.length, tables: requiredTables.length }));
} finally {
  await closeDb();
}
