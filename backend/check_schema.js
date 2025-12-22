import { getDb } from './models/db.js';

async function checkSchema() {
  const db = await getDb();
  
  console.log('\n=== INVOICES TABLE STRUCTURE ===');
  const invoicesSchema = await db.all(
    `SELECT column_name, data_type FROM information_schema.columns 
     WHERE table_schema = 'public' AND table_name = 'invoices' 
     ORDER BY ordinal_position`
  );
  console.log('Columns:', invoicesSchema.map(col => `${col.column_name} (${col.data_type})`).join(', '));
  
  console.log('\n=== USERS TABLE STRUCTURE ===');
  const usersSchema = await db.all(
    `SELECT column_name, data_type FROM information_schema.columns 
     WHERE table_schema = 'public' AND table_name = 'users' 
     ORDER BY ordinal_position`
  );
  console.log('Columns:', usersSchema.map(col => `${col.column_name} (${col.data_type})`).join(', '));

  
  console.log('\n=== CUSTOMERS TABLE STRUCTURE ===');
  const customersSchema = await db.all(
    `SELECT column_name FROM information_schema.columns 
     WHERE table_schema = 'public' AND table_name = 'customers' 
     ORDER BY ordinal_position`
  );
  console.log('Columns:', customersSchema.map(col => col.column_name).join(', '));
  
  await db.close();
}

checkSchema().catch(console.error);
