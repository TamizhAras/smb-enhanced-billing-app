import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { getDb } from '../models/db.js';
import QRCode from 'qrcode';

export class PosError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const hash = (text) => createHash('sha256').update(text).digest('hex');
const signature = (text) => createHmac('sha256', process.env.POS_SIGNING_SECRET || process.env.JWT_SECRET || 'devsecret')
  .update('smb-pos-snapshot:' + text).digest();

function sign(record) {
  const text = Buffer.from(JSON.stringify(record)).toString('base64url');
  return text + '.' + signature(text).toString('base64url');
}

function readSigned(value, register, kind) {
  if (typeof value !== 'string' || value.length > 2000) throw new PosError(400, 'Invalid saved catalog signature');
  const [text, digest, extra] = value.split('.');
  const actual = Buffer.from(digest || '', 'base64url');
  const expected = signature(text);
  if (extra !== undefined || actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    throw new PosError(400, 'Invalid saved catalog signature');
  }
  const record = JSON.parse(Buffer.from(text, 'base64url').toString());
  if (record.registerId !== register.id || record.kind !== kind) {
    throw new PosError(400, 'Saved catalog entry belongs to another register');
  }
  return record;
}

export const posMoney = (value) => Number.isSafeInteger(value) && value >= 0 && value <= 2147483647;
export const posId = (value) => typeof value === 'string' && /^[a-f0-9-]{36}$/i.test(value);
export const posQuantity = (value) => Number.isSafeInteger(value) && value >= 0 && value <= 1000000000000;
export const cleanPosText = (value) => typeof value === 'string' ? value.trim() : '';
const inventoryPrefix = 'inventory:';
const isInventoryItem = (id) => id.startsWith(inventoryPrefix);

export async function scopedBranch(actor, branchId, db = getDb()) {
  if (!actor.tenantId || !['owner', 'manager'].includes(actor.role) ||
      (actor.role === 'manager' && actor.branchId !== branchId)) {
    throw new PosError(403, 'This branch is outside your POS permissions');
  }
  const result = await db.query('SELECT id, name FROM branches WHERE tenant_id = $1 AND id = $2', [actor.tenantId, branchId]);
  if (!result.rowCount) throw new PosError(404, 'Branch not found');
  return result.rows[0];
}

export async function pairRegister(actor, branchId, name, operatorId) {
  await scopedBranch(actor, branchId);
  const db = getDb();
  const result = await db.query(
    `SELECT id FROM users WHERE tenant_id = $1 AND id = $2
       AND ((id = $4 AND role = 'owner') OR (branch_id = $3 AND role IN ('manager','staff')))`,
    [actor.tenantId, operatorId || actor.id, branchId, actor.id]
  );
  if (!result.rowCount) throw new PosError(400, 'Select an eligible operator for this branch');
  const id = randomUUID();
  const credential = randomBytes(32).toString('base64url');
  await db.query(
    `INSERT INTO pos_registers (id, tenant_id, branch_id, operator_id, name, credential_hash, supervisor_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [id, actor.tenantId, branchId, result.rows[0].id, name, hash(credential), actor.id]
  );
  return { id, token: id + '.' + credential };
}

export async function authenticateRegister(header) {
  const match = /^Bearer ([a-f0-9-]{36})\.([A-Za-z0-9_-]{43})$/i.exec(header || '');
  if (!match) throw new PosError(401, 'Register authorization is missing');
  const result = await getDb().query(
    `SELECT register.*, operator.role, COALESCE(operator.name, operator.username) AS operator_name,
            supervisor.id AS eligible_supervisor, COALESCE(supervisor.name, supervisor.username) AS supervisor_name
     FROM pos_registers register JOIN users operator ON operator.id = register.operator_id
     LEFT JOIN users supervisor ON supervisor.id = register.supervisor_id
       AND supervisor.tenant_id = register.tenant_id AND
       (supervisor.role = 'owner' OR (supervisor.role = 'manager' AND supervisor.branch_id = register.branch_id))
     WHERE register.id = $1 AND register.credential_hash = $2 AND register.revoked_at IS NULL
       AND operator.tenant_id = register.tenant_id
       AND (operator.role = 'owner' OR (operator.branch_id = register.branch_id AND operator.role IN ('manager','staff')))`,
    [match[1], hash(match[2])]
  );
  if (!result.rowCount) throw new PosError(401, 'Register authorization is no longer valid');
  return result.rows[0];
}

export async function getBranchPosData(branchId, tenantId, db = getDb()) {
  const result = await db.query(
    `SELECT item.id::text AS id, product.name, product.kind, item.label, item.unit, item.barcode, NULL::text AS category,
            COALESCE(price.price_minor, item.default_price_minor) AS "priceMinor",
            COALESCE(stock.quantity, 0)::double precision AS stock
     FROM catalog_items item
     JOIN catalog_products product ON product.tenant_id = item.tenant_id AND product.id = item.product_id
     LEFT JOIN catalog_branch_prices price ON price.tenant_id = $1 AND price.branch_id = $2 AND price.item_id = item.id
     LEFT JOIN pos_branch_stock stock ON stock.tenant_id = $1 AND stock.branch_id = $2 AND stock.item_id = item.id
     WHERE item.tenant_id = $1
     UNION ALL
     SELECT 'inventory:' || inventory.id, inventory.name, 'counted', '', 'unit', inventory.sku, inventory.category,
            ROUND(COALESCE(inventory.selling_price, 0)::numeric * 100)::integer,
            COALESCE(inventory.quantity, 0)::double precision
     FROM inventory
     WHERE inventory.tenant_id = $1 AND inventory.branch_id = $2
       AND COALESCE(inventory.selling_price, 0) BETWEEN 0 AND 21474836
     ORDER BY name, label, id`, [tenantId, branchId]
  );
  const settings = await db.query(
    'SELECT discount_limit AS "discountLimit", partial_payments AS "partialPayments", upi_id AS "upiId", cross_branch_returns AS "crossBranchReturns" FROM pos_branch_settings WHERE tenant_id = $1 AND branch_id = $2',
    [tenantId, branchId]
  );
  return { items: result.rows, settings: settings.rows[0] || { discountLimit: 0, partialPayments: false, upiId: '', crossBranchReturns: false } };
}

export async function registerSnapshot(register) {
  return getDb().transaction(async (db) => {
    await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const { tenant_id: tenantId, branch_id: branchId } = register;
    const branch = await db.query(
      `SELECT branch.name AS "branchName", tenant.name AS "organizationName", tenant.business_type AS "businessType"
       FROM branches branch JOIN tenants tenant ON tenant.id = branch.tenant_id WHERE branch.id = $1`, [branchId]
    );
    const { items, settings } = await getBranchPosData(branchId, tenantId, db);
    const { rows: customers } = await db.query(
      `SELECT id, name FROM customers WHERE tenant_id = $1 AND (branch_id = $2 OR branch_id IS NULL)
       AND COALESCE(status, 'active') <> 'inactive' ORDER BY name, id`, [tenantId, branchId]
    );
    const upi = settings.upiId ? new URLSearchParams({ pa: settings.upiId, pn: branch.rows[0].organizationName, cu: 'INR' }) : null;
    return {
      ...branch.rows[0], branchId, registerId: register.id, registerName: register.name,
      operatorName: register.operator_name, operatorRole: register.role, supervisorName: register.supervisor_name,
      settings, customers,
      upiQr: upi ? await QRCode.toDataURL('upi://pay?' + upi.toString(), { width: 280, margin: 3 }) : null,
      policy: sign({ kind: 'policy', registerId: register.id, discountLimit: settings.discountLimit,
        partialPayments: settings.partialPayments,
        approvalId: ['owner', 'manager'].includes(register.role) ? register.operator_id : register.eligible_supervisor }),
      items: items.map((item) => ({ ...item, quote: sign({
        kind: 'item', registerId: register.id, id: item.id, priceMinor: item.priceMinor,
        itemKind: item.kind, name: item.label ? item.name + ' · ' + item.label : item.name, unit: item.unit
      }) }))
    };
  });
}

export async function adjustPosStock(actor, branchId, itemId, quantityMilli, kind, reason) {
  return getDb().transaction(async (db) => {
    await scopedBranch(actor, branchId, db);
    if (isInventoryItem(itemId)) {
      if (quantityMilli % 1000 !== 0) throw new PosError(400, 'Use a whole unit quantity');
      const inventoryId = itemId.slice(inventoryPrefix.length);
      const { rows: [item] } = await db.query(
        `SELECT name, COALESCE(quantity, 0) AS quantity FROM inventory
         WHERE tenant_id = $1 AND branch_id = $2 AND id = $3 FOR UPDATE`,
        [actor.tenantId, branchId, inventoryId]
      );
      if (!item) throw new PosError(404, 'Stock item not found');
      const quantity = quantityMilli / 1000;
      const balance = await writeInventoryMovement(db, {
        tenantId: actor.tenantId, branchId, itemId, name: item.name, kind, reason, actorId: actor.id,
        change: kind === 'count' ? quantity - item.quantity : quantity
      });
      return { quantity: balance };
    }
    const result = await db.query('SELECT product.kind FROM catalog_items item JOIN catalog_products product ON product.id = item.product_id WHERE item.tenant_id = $1 AND item.id = $2', [actor.tenantId, itemId]);
    if (!result.rowCount || result.rows[0].kind === 'service') throw new PosError(404, 'Stock item not found');
    if (result.rows[0].kind !== 'measured' && quantityMilli % 1000 !== 0) throw new PosError(400, 'Use a whole unit quantity');
    const quantity = quantityMilli / 1000;
    const previous = await lockStock(db, actor.tenantId, branchId, itemId);
    const change = kind === 'count' ? quantity - previous : quantity;
    const balance = await writeMovement(db, { tenantId: actor.tenantId, branchId, itemId, change, kind, reason, actorId: actor.id });
    return { quantity: balance };
  });
}

async function lockStock(db, tenantId, branchId, itemId) {
  await db.query(`INSERT INTO pos_branch_stock (tenant_id, branch_id, item_id) VALUES ($1, $2, $3)
                  ON CONFLICT (tenant_id, branch_id, item_id) DO NOTHING`, [tenantId, branchId, itemId]);
  const stock = await db.query(`SELECT quantity::double precision AS quantity FROM pos_branch_stock
                               WHERE tenant_id = $1 AND branch_id = $2 AND item_id = $3 FOR UPDATE`, [tenantId, branchId, itemId]);
  return stock.rows[0].quantity;
}

async function writeMovement(db, { tenantId, branchId, itemId, change, kind, reason, actorId, saleId = null, approvedBy = null }) {
  const result = await db.query(
    `UPDATE pos_branch_stock SET quantity = quantity + $4 WHERE tenant_id = $1 AND branch_id = $2 AND item_id = $3
     RETURNING quantity::double precision AS quantity`, [tenantId, branchId, itemId, change]
  );
  const balance = result.rows[0].quantity;
  await db.query(
    `INSERT INTO pos_stock_movements (id, tenant_id, branch_id, item_id, change, balance, kind, reason, actor_id, sale_id, needs_review, approved_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
    [randomUUID(), tenantId, branchId, itemId, change, balance, kind, reason, actorId, saleId,
      balance < 0 || (kind === 'sale' && Boolean(reason)), approvedBy]
  );
  return balance;
}

async function writeInventoryMovement(db, { tenantId, branchId, itemId, name, change, kind, reason, actorId, saleId = null, approvedBy = null }) {
  const inventoryId = itemId.slice(inventoryPrefix.length);
  const result = await db.query(
    `UPDATE inventory SET quantity = COALESCE(quantity, 0) + $4, updated_at = now()
     WHERE tenant_id = $1 AND branch_id = $2 AND id = $3 RETURNING quantity`,
    [tenantId, branchId, inventoryId, change]
  );
  const balance = result.rows[0]?.quantity ?? null;
  const missing = 'Item was removed from branch Inventory before this register synced.';
  const note = balance === null ? (reason ? reason + ' ' + missing : missing) : reason;
  await db.query(
    `INSERT INTO pos_stock_movements
       (id, tenant_id, branch_id, inventory_id, inventory_name, change, balance, kind, reason, actor_id, sale_id, needs_review, approved_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
    [randomUUID(), tenantId, branchId, inventoryId, name, change, balance, kind, note, actorId, saleId,
      balance === null || balance < 0 || (kind === 'sale' && Boolean(reason)), approvedBy]
  );
  return balance;
}

export const round = (numerator, denominator) => Number((numerator + denominator / 2n) / denominator);

// Records stock received by a branch when a manager approves a pending
// receipt-backed return.  This deliberately reuses the same movement writers
// as online/offline checkout so analytics and inventory reconciliation see the
// approval as a normal return movement.
export async function recordReturnMovement(db, { tenantId, branchId, itemId, name, itemKind, quantityMilli, reason, actorId, saleId }) {
  if (itemKind === 'service') return null;
  const change = quantityMilli / 1000;
  if (isInventoryItem(itemId)) {
    return writeInventoryMovement(db, { tenantId, branchId, itemId, name, change, kind: 'return', reason, actorId, saleId });
  }
  await lockStock(db, tenantId, branchId, itemId);
  return writeMovement(db, { tenantId, branchId, itemId, change, kind: 'return', reason, actorId, saleId });
}

export async function recordCatalogMovement(db, { tenantId, branchId, itemId, change, kind, reason, actorId, saleId = null }) {
  if (isInventoryItem(itemId)) throw new PosError(400, 'Branch transfers require a catalog item');
  const item = await db.query(
    `SELECT product.kind, COALESCE(product.name, item.label) AS name
       FROM catalog_items item JOIN catalog_products product
         ON product.tenant_id = item.tenant_id AND product.id = item.product_id
      WHERE item.tenant_id = $1 AND item.id = $2`, [tenantId, itemId]
  );
  if (!item.rowCount || item.rows[0].kind === 'service') throw new PosError(400, 'Only stocked catalog items can be transferred');
  const previous = await lockStock(db, tenantId, branchId, itemId);
  if (kind === 'transfer_out' && previous < change) throw new PosError(409, 'Insufficient source stock for this transfer');
  return writeMovement(db, { tenantId, branchId, itemId, change, kind, reason, actorId, saleId });
}

function validateOfflineRefunds(refunds, lines, submission, total, paid) {
  if (!Array.isArray(refunds) || refunds.length > 500) throw new PosError(400, 'Invalid return list');
  if (!refunds.length) return [];
  if (submission.upiMinor !== 0 || total !== paid) {
    throw new PosError(400, 'Offline cash refunds require a fully cash-paid sale');
  }
  const amounts = new Map();
  let preceding = 0;
  for (const line of lines) {
    const all = round(BigInt(preceding + line.total) * BigInt(submission.discountPercent), 100n);
    const previous = round(BigInt(preceding) * BigInt(submission.discountPercent), 100n);
    amounts.set(line.id, { line, net: line.total - all + previous, returned: 0 });
    preceding += line.total;
  }
  const ids = new Set();
  return refunds.map((refund) => {
    const entry = amounts.get(refund?.itemId);
    const reason = cleanPosText(refund?.reason);
    const date = new Date(refund?.created);
    if (!entry || !posId(refund.id) || ids.has(refund.id) || !posId(refund.shiftId) ||
        !posQuantity(refund.quantityMilli) || !refund.quantityMilli || typeof refund.sellable !== 'boolean' ||
        !reason || reason.length > 300 || !Number.isFinite(date.getTime()) ||
        entry.returned + refund.quantityMilli > entry.line.quantity ||
        (entry.line.itemKind !== 'measured' && refund.quantityMilli % 1000 !== 0)) {
      throw new PosError(400, 'Invalid offline return');
    }
    ids.add(refund.id);
    const unit = BigInt(entry.line.quantity);
    const from = round(BigInt(entry.net) * BigInt(entry.returned), unit);
    entry.returned += refund.quantityMilli;
    const cash = round(BigInt(entry.net) * BigInt(entry.returned), unit) - from;
    if (cash !== refund.cashMinor) throw new PosError(400, 'Refund amount differs from the original sale');
    return { ...refund, reason, date, line: entry.line, cash };
  });
}

function validateSale(register, submission) {
  const { id, number, created, cashMinor, upiMinor, discountPercent, customerId, shiftId } = submission;
  const date = new Date(created);
  if (!posId(id) || number !== ('POS-' + id.toUpperCase()) || typeof created !== 'string' || !Number.isFinite(date.getTime()) ||
      !posMoney(cashMinor) || !posMoney(upiMinor) || !posId(shiftId) || (customerId && typeof customerId !== 'string') ||
      !Array.isArray(submission.lines) || submission.lines.length === 0 || submission.lines.length > 500) {
    throw new PosError(400, 'Invalid sale');
  }
  const policy = readSigned(submission.policy, register, 'policy');
  const reason = cleanPosText(submission.discountReason);
  if (!Number.isInteger(discountPercent) || discountPercent < 0 || discountPercent > policy.discountLimit ||
      reason.length > 300 || (discountPercent > 0 && !reason)) {
    throw new PosError(400, 'Discount is outside the saved limit or needs a reason');
  }
  const seen = new Set();
  let subtotal = 0;
  const lines = submission.lines.map((line) => {
    const item = readSigned(line?.quote, register, 'item');
    const quantity = line.quantityMilli;
    const override = cleanPosText(line.overrideReason);
    if (item.id !== line.itemId || seen.has(item.id) || !posQuantity(quantity) || quantity === 0 ||
        (item.itemKind !== 'measured' && quantity % 1000 !== 0) ||
        (override && (!(policy.approvalId ||
          (!Object.hasOwn(policy, 'approvalId') && ['owner', 'manager'].includes(register.role))) || override.length > 300))) {
      throw new PosError(400, 'Invalid item quantity or stock override');
    }
    seen.add(item.id);
    const total = round(BigInt(item.priceMinor) * BigInt(quantity), 1000n);
    subtotal += total;
    return { ...item, quantity, total, override, approvedBy: override ? policy.approvalId || register.operator_id : null };
  });
  if (!posMoney(subtotal)) throw new PosError(400, 'Sale total is too large');
  const discount = round(BigInt(subtotal) * BigInt(discountPercent), 100n);
  const total = subtotal - discount;
  const paid = cashMinor + upiMinor;
  if (paid > total || (paid < total && (!customerId || !policy.partialPayments))) {
    throw new PosError(400, 'Payment does not cover this sale');
  }
  return { date, lines, subtotal, discount, total, paid, reason };
}

export async function syncPosSale(register, submission) {
  if (!submission || !posId(submission.id)) throw new PosError(400, 'Invalid sale ID');
  const { id, number, cashMinor, upiMinor, discountPercent, customerId } = submission;
  const { tenant_id: tenantId, branch_id: branchId } = register;
  return getDb().transaction(async (db) => {
    const claimed = await db.query(
      `INSERT INTO pos_sales (id, register_id, invoice_id, payload) VALUES ($1,$2,$1,$3)
       ON CONFLICT (id) DO NOTHING RETURNING id`, [id, register.id, JSON.stringify(submission)]
    );
    if (!claimed.rowCount) {
      const existing = await db.query('SELECT 1 FROM pos_sales WHERE id = $1 AND register_id = $2 AND payload = $3::jsonb', [id, register.id, JSON.stringify(submission)]);
      if (!existing.rowCount) throw new PosError(409, 'Sale ID already exists with different details');
      return { id, duplicate: true };
    }
    const { date, lines, subtotal, discount, total, paid, reason } = validateSale(register, submission);
    const refunds = validateOfflineRefunds(submission.refunds ?? [], lines, submission, total, paid);
    const customer = customerId ? (await db.query(
      'SELECT id, name FROM customers WHERE id = $1 AND tenant_id = $2 AND (branch_id = $3 OR branch_id IS NULL)',
      [customerId, tenantId, branchId]
    )).rows[0] : null;
    if (customerId && !customer) throw new PosError(409, 'Customer is no longer available in this branch');
    const invoiceItems = lines.map((line) => ({
      description: line.name, quantity: line.quantity / 1000, rate: line.priceMinor / 100, amount: line.total / 100
    }));
    const status = paid === total ? 'paid' : paid > 0 ? 'partial' : 'pending';
    const customerName = customer?.name || 'Walk-in';
    await db.query(
      `INSERT INTO invoices (id,tenant_id,branch_id,invoice_number,customer_id,customer_name,amount,status,items,
        subtotal,discount_type,discount_value,discount_amount,tax_amount,total_amount,paid_amount,outstanding_amount,
        issue_date,due_date,created_at,updated_at,currency,is_recurring,notes)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'percentage',$11,$12,0,$7,$13,$14,$15,$15,$15,now(),'INR',false,$16)`,
      [id, tenantId, branchId, number, customer?.id || null, customerName, total / 100, status,
        JSON.stringify(invoiceItems), subtotal / 100, discountPercent, discount / 100, paid / 100,
        (total - paid) / 100, date, reason || null]
    );
    for (const [method, amount] of [['cash', cashMinor], ['upi', upiMinor]]) {
      if (!amount) continue;
      await db.query(
        `INSERT INTO payments (id,invoice_id,invoice_number,customer_id,customer_name,tenant_id,branch_id,amount,method,payment_date,created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$10)`,
        [randomUUID(), id, number, customer?.id || null, customerName, tenantId, branchId, amount / 100, method, date]
      );
    }
    for (const line of lines.filter((entry) => entry.itemKind !== 'service').sort((a, b) => a.id.localeCompare(b.id))) {
      const movement = { tenantId, branchId, itemId: line.id, change: -line.quantity / 1000, name: line.name,
        kind: 'sale', reason: line.override || null, actorId: register.operator_id, saleId: id, approvedBy: line.approvedBy };
      if (isInventoryItem(line.id)) await writeInventoryMovement(db, movement);
      else {
        await lockStock(db, tenantId, branchId, line.id);
        await writeMovement(db, movement);
      }
    }
    for (const refund of refunds) {
      const creditNumber = 'RET-' + refund.id.toUpperCase();
      await db.query(
        `INSERT INTO invoices (id,tenant_id,branch_id,invoice_number,customer_id,customer_name,amount,status,items,
          subtotal,tax_amount,total_amount,paid_amount,outstanding_amount,issue_date,due_date,created_at,updated_at,currency,is_recurring,notes)
         VALUES ($1,$2,$3,$4,$5,$6,$7,'paid',$8,$7,0,$7,$7,0,$9,$9,$9,now(),'INR',false,$10)`,
        [refund.id, tenantId, branchId, creditNumber, customer?.id || null, customerName, -refund.cash / 100,
          JSON.stringify([{ description: refund.line.name, quantity: -refund.quantityMilli / 1000,
            rate: refund.line.priceMinor / 100, amount: -refund.cash / 100 }]), refund.date, 'Return against ' + number + ': ' + refund.reason]
      );
      if (refund.cash > 0) await db.query(
        `INSERT INTO payments (id,invoice_id,invoice_number,customer_id,customer_name,tenant_id,branch_id,amount,method,payment_date,created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'cash',$9,$9)`,
        [randomUUID(), refund.id, creditNumber, customer?.id || null, customerName, tenantId, branchId, -refund.cash / 100, refund.date]
      );
      await db.query(
        `INSERT INTO pos_returns (id,register_id,sale_id,credit_invoice_id,state,payload)
         VALUES ($1,$2,$3,$1,'cash_refunded',$4)`,
        [refund.id, register.id, id, JSON.stringify(submission.refunds.find((entry) => entry.id === refund.id))]
      );
      if (refund.sellable && refund.line.itemKind !== 'service') {
        const update = isInventoryItem(refund.itemId) ? writeInventoryMovement : writeMovement;
        await update(db, { tenantId, branchId, itemId: refund.itemId, change: refund.quantityMilli / 1000,
          name: refund.line.name, kind: 'return', reason: refund.reason, actorId: register.operator_id, saleId: id });
      }
    }
    return { id, duplicate: false };
  });
}
