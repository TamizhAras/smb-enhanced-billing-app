import { getDb } from '../models/db.js';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const migrationFiles = [
  '001_init.sql',
  '002_ai_insights_tables.sql',
  '003_comprehensive_ai_insights.sql',
  '005_safe_migration.sql',
  '006_add_missing_columns.sql',
  '007_complete_customer_fields.sql',
  '008_final_alignment.sql',
  '009_invoice_complete_fields.sql',
  '010_branch_enhanced_fields.sql',
  '011_fix_postgres_schema.sql',
  '012_add_user_fields.sql',
  '013_fix_missing_columns.sql',
  '014_fix_more_missing_columns.sql',
  '015_fix_branch_and_tenant_columns.sql',
  '016_fix_tax_and_templates.sql',
  '017_pos_catalog.sql',
  '018_pos_registers.sql',
  '019_pos_returns.sql',
  '020_pos_supervisor.sql',
  '021_pos_web_inventory.sql',
  '022_user_status.sql',
  '023_cross_branch_returns.sql',
  '024_return_review_approval.sql',
  '025_pos_transfers.sql',
  '026_transfer_receipt_idempotency.sql',
  '027_invoice_uniqueness.sql',
  '028_pos_stock_reports.sql',
  '029_customer_visits.sql',
  '030_workspace_persistence.sql',
  '031_message_deliveries.sql',
  '032_users_username_compatibility.sql',
  '033_branches_type_compatibility.sql',
  '034_inventory_columns_compatibility.sql',
  '035_schema_reconciliation.sql'
];

export async function runMigrations(closeConn = false, { strict = true, files = migrationFiles, db: providedDb = null } = {}) {
  const db = providedDb || await getDb();
  
  console.log('Running migrations...');
  const applied = [];
  const errors = [];
  
  for (const file of files) {
    const filePath = path.join(__dirname, file);
    
    if (fs.existsSync(filePath)) {
      console.log(`Applying migration: ${file}`);
      const migration = fs.readFileSync(filePath, 'utf-8');
      try {
        await db.exec(migration);
        applied.push(file);
        console.log(`✓ ${file} applied successfully`);
      } catch (error) {
        errors.push({ file, message: error.message });
        console.error(`✗ Error applying ${file}:`, error.message);
        // Continue collecting failures so callers receive the complete error list.
      }
    } else {
      console.log(`⚠ Migration file not found: ${file}`);
      errors.push({ file, message: 'Migration file not found' });
    }
  }
  
  console.log('\nAll migrations completed.');
  if (errors.length && strict) {
    const summary = errors.map((entry) => `${entry.file}: ${entry.message}`).join('; ');
    if (closeConn) await db.close();
    throw new Error(`Migration readiness failed: ${summary}`);
  }
  if (closeConn) {
    await db.close();
  }
  return { applied, errors };
}

if (process.argv[1] === __filename) {
  runMigrations(true);
}
