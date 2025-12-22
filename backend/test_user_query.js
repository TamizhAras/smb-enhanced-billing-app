import { getDb } from './models/db.js';

async function testUserQuery() {
  const db = getDb();
  try {
    console.log('Testing user query...');
    const result = await db.query(
      'SELECT * FROM users WHERE username = $1 OR email = $1 OR name = $1 LIMIT 1',
      ['admin']
    );
    console.log('User found:', result.rows[0]);
  } catch (error) {
    console.error('Error querying user:', error);
  }
}

testUserQuery();
