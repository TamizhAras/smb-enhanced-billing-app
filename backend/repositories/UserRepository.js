import { getDb } from '../models/db.js';

export class UserRepository {
  async createUser({ id, tenantId, branchId, username, name, email, passwordHash, role }, db = getDb()) {
    await db.query(
      'INSERT INTO users (id, tenant_id, branch_id, username, name, email, password_hash, role, status) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, \'active\')',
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
      'SELECT id, tenant_id AS "tenantId", branch_id AS "branchId", username, name, email, role, status, created_at AS "createdAt" FROM users WHERE tenant_id = $1',
      [tenantId]
    );
    return result.rows;
  }

  async getUserById(id, tenantId) {
    const db = getDb();
    const result = await db.query(
      'SELECT id, tenant_id AS "tenantId", branch_id AS "branchId", username, name, email, role, status, created_at AS "createdAt" FROM users WHERE id = $1 AND tenant_id = $2',
      [id, tenantId]
    );
    return result.rows[0];
  }

  async updateUser(id, tenantId, updates) {
    const fields = [];
    const values = [];
    const fieldMap = { name: 'name', email: 'email', role: 'role', branchId: 'branch_id', status: 'status' };
    for (const [key, value] of Object.entries(updates)) {
      if (fieldMap[key] && value !== undefined) {
        fields.push(`${fieldMap[key]} = $${values.length + 1}`);
        values.push(value);
      }
    }
    if (!fields.length) return this.getUserById(id, tenantId);
    values.push(id, tenantId);
    const db = getDb();
    await db.query(`UPDATE users SET ${fields.join(', ')} WHERE id = $${values.length - 1} AND tenant_id = $${values.length}`, values);
    return this.getUserById(id, tenantId);
  }

  async deleteUser(id, tenantId) {
    const db = getDb();
    const result = await db.query('DELETE FROM users WHERE id = $1 AND tenant_id = $2', [id, tenantId]);
    return result.rowCount > 0;
  }
}
