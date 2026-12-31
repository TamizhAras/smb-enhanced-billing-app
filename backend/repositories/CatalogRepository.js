import { randomUUID } from 'node:crypto';
import { getDb } from '../models/db.js';

export async function listCatalog(tenantId, branchId) {
  const result = await getDb().query(
    `SELECT product.id AS "productId", product.name, product.kind,
            item.id AS "itemId", item.label, item.unit, item.barcode,
            item.default_price_minor AS "defaultPriceMinor",
            price.price_minor AS "branchPriceMinor"
     FROM catalog_products product
     JOIN catalog_items item ON item.tenant_id = product.tenant_id AND item.product_id = product.id
     LEFT JOIN catalog_branch_prices price
       ON price.tenant_id = item.tenant_id AND price.item_id = item.id AND price.branch_id = $2
     WHERE product.tenant_id = $1
     ORDER BY product.name, item.label, item.id`,
    [tenantId, branchId]
  );
  return result.rows;
}

export async function createCatalogProduct(tenantId, { name, kind, items }) {
  const productId = randomUUID();
  await getDb().transaction(async (db) => {
    await db.query(
      'INSERT INTO catalog_products (id, tenant_id, name, kind) VALUES ($1, $2, $3, $4)',
      [productId, tenantId, name, kind]
    );
    for (const item of items) {
      await db.query(
        `INSERT INTO catalog_items (id, tenant_id, product_id, label, unit, barcode, default_price_minor)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [randomUUID(), tenantId, productId, item.label, item.unit, item.barcode, item.defaultPriceMinor]
      );
    }
  });
  return productId;
}

export async function deleteCatalogProduct(tenantId, productId) {
  return getDb().transaction(async (db) => {
    await db.query(
      'DELETE FROM pos_branch_stock WHERE tenant_id = $1 AND item_id IN (SELECT id FROM catalog_items WHERE tenant_id = $1 AND product_id = $2)',
      [tenantId, productId]
    );
    await db.query(
      'DELETE FROM catalog_items WHERE tenant_id = $1 AND product_id = $2',
      [tenantId, productId]
    );
    const deleted = await db.query(
      'DELETE FROM catalog_products WHERE tenant_id = $1 AND id = $2',
      [tenantId, productId]
    );
    return deleted.rowCount > 0;
  });
}

export async function setDefaultPrice(tenantId, itemId, priceMinor) {
  const result = await getDb().query(
    'UPDATE catalog_items SET default_price_minor = $3 WHERE tenant_id = $1 AND id = $2',
    [tenantId, itemId, priceMinor]
  );
  return result.rowCount > 0;
}

export async function setBranchPrice(tenantId, branchId, itemId, priceMinor) {
  return getDb().transaction(async (db) => {
    const result = await db.query(
      `SELECT 1 FROM branches AS branch CROSS JOIN catalog_items AS item
       WHERE branch.tenant_id = $1 AND branch.id = $2 AND item.tenant_id = $1 AND item.id = $3
       FOR KEY SHARE OF branch, item`,
      [tenantId, branchId, itemId]
    );
    if (result.rowCount === 0) return false;

    if (priceMinor === null) {
      await db.query(
        'DELETE FROM catalog_branch_prices WHERE tenant_id = $1 AND branch_id = $2 AND item_id = $3',
        [tenantId, branchId, itemId]
      );
    } else {
      await db.query(
        `INSERT INTO catalog_branch_prices (tenant_id, branch_id, item_id, price_minor)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (tenant_id, branch_id, item_id)
         DO UPDATE SET price_minor = EXCLUDED.price_minor`,
        [tenantId, branchId, itemId, priceMinor]
      );
    }
    return true;
  });
}
