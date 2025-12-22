import { getDb } from './models/db.js';

async function checkDbName() {
  const db = getDb();
  try {
    const result = await db.query('SELECT current_database()');
    console.log('Connected to database:', result.rows[0].current_database);
  } catch (error) {
    console.error('Error:', error);
  }
}

checkDbName();
