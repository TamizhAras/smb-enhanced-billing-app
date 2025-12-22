import { getDb } from './models/db.js';

async function listTables() {
  const db = await getDb();
  
  try {
    console.log('\n=== DATABASE TABLES ===');
    const tables = await db.all(`
      SELECT table_name 
      FROM information_schema.tables 
      WHERE table_schema = 'public' 
      AND table_type = 'BASE TABLE'
      ORDER BY table_name;
    `);

    if (tables.length === 0) {
      console.log('No tables found in the database.');
    } else {
      tables.forEach((table, index) => {
        console.log(`${index + 1}. ${table.table_name}`);
      });
      console.log(`\nTotal: ${tables.length} tables`);
    }

  } catch (error) {
    console.error('Error listing tables:', error);
  }
}

listTables().catch(console.error);
