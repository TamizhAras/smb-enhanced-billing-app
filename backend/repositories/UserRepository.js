import { getDb } from '../models/db.js';

export class UserRepository {
  async createUser({ id, tenantId, branchId, username, name, email, passwordHash, role }) {
    const db = getDb();
    await db.query(
      'INSERT INTO users (id, tenant_id, branch_id, username, name, email, password_hash, role) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)',
      [id, tenantId, branchId, username, name, email, passwordHash, role]
    );
  }

  async getUserByUsername(username) {
    // Support username, email, and name as login identifier
    const db = getDb();
    try {
      const result = await db.query(
        'SELECT * FROM users WHERE "username" = $1 OR "email" = $1 OR "name" = $1 LIMIT 1',
        [username]
      );
      return result.rows[0];
    } catch (error) {
      console.error('Error in getUserByUsername:', error);
      // Fallback query to check if columns exist
      try {
        console.log('Attempting fallback query...');
        const result = await db.query('SELECT * FROM users WHERE username = $1 LIMIT 1', [username]);
        return result.rows[0];
      } catch (e) {
        throw error;
      }
    }
  }

  async getUsersByTenant(tenantId) {
    const db = getDb();
    const result = await db.query(
      'SELECT * FROM users WHERE tenant_id = $1',
      [tenantId]
    );
    return result.rows;
  }
}
