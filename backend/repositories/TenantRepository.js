import { getDb } from '../models/db.js';

export class TenantRepository {
  async createTenant({ id, name, email, businessType }, db = getDb()) {
    await db.query(
      'INSERT INTO tenants (id, name, email, business_type) VALUES ($1, $2, $3, $4)',
      [id, name, email, businessType]
    );
  }

  async getTenantById(id) {
    const db = getDb();
    const result = await db.query(
      'SELECT * FROM tenants WHERE id = $1 LIMIT 1',
      [id]
    );
    return result.rows[0];
  }

  async getAllTenants() {
    const db = getDb();
    const result = await db.query('SELECT * FROM tenants');
    return result.rows;
  }
}
