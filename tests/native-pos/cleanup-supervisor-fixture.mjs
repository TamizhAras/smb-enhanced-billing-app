import { closeDb, getDb } from '../../backend/models/db.js';

const [, , tenantId, userId, registerId, movementReason] = process.argv;
if (!tenantId || !userId || !registerId || !movementReason) {
  throw new Error('tenantId, userId, registerId, and movementReason are required');
}

const db = getDb();
try {
  await db.transaction(async (client) => {
    await client.query(
      `DELETE FROM pos_stock_movements
       WHERE tenant_id = $1 AND actor_id = $2 AND reason = $3`,
      [tenantId, userId, movementReason]
    );
    await client.query(
      'DELETE FROM pos_registers WHERE id = $1 AND tenant_id = $2',
      [registerId, tenantId]
    );
    await client.query(
      'DELETE FROM users WHERE id = $1 AND tenant_id = $2',
      [userId, tenantId]
    );
  });
  process.stdout.write('Supervisor UI fixture cleanup passed.\n');
} finally {
  await closeDb();
}
