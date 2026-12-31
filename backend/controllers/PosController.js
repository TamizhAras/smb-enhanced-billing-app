import express from 'express';
import { randomUUID } from 'node:crypto';
import { authenticateToken, requireTenantAccess } from '../middleware/auth.js';
import { getDb } from '../models/db.js';
import {
  PosError, adjustPosStock, authenticateRegister, cleanPosText, getBranchPosData,
  pairRegister, posId, posMoney, posQuantity, recordCatalogMovement, recordReturnMovement, registerSnapshot, scopedBranch, syncPosSale, round
} from '../services/PosService.js';

const router = express.Router();
const account = [authenticateToken, requireTenantAccess];
const route = (handler) => (req, res, next) => Promise.resolve(handler(req, res)).catch(next);

router.get('/branches/:branchId/admin', ...account, route(async (req, res) => {
  const { branchId } = req.params;
  await scopedBranch(req.user, branchId);
  const { items, settings } = await getBranchPosData(branchId, req.tenantId);
  const { rows: registers } = await getDb().query(
    `SELECT id, name, revoked_at AS "revokedAt" FROM pos_registers
     WHERE tenant_id = $1 AND branch_id = $2 ORDER BY created_at DESC LIMIT 100`, [req.tenantId, branchId]
  );
  const { rows: movements } = await getDb().query(
    `SELECT movement.id, movement.sale_id AS "saleId", movement.item_id AS "itemId", movement.inventory_id AS "inventoryId",
            COALESCE(product.name, movement.inventory_name) AS name, item.label,
            movement.change, movement.balance, movement.kind, movement.reason,
            movement.needs_review AS "needsReview", movement.created_at AS "createdAt", operator.username AS "operator",
            approver.username AS "approvedBy"
     FROM pos_stock_movements movement
     LEFT JOIN catalog_items item ON item.id = movement.item_id
     LEFT JOIN catalog_products product ON product.id = item.product_id
     JOIN users operator ON operator.id = movement.actor_id
     LEFT JOIN users approver ON approver.id = movement.approved_by
     WHERE movement.tenant_id = $1 AND movement.branch_id = $2
     ORDER BY movement.created_at DESC LIMIT 50`, [req.tenantId, branchId]
  );
  const { rows: stockReports } = await getDb().query(
    `SELECT report.id, report.item_id AS "itemId", report.item_name AS "itemName", report.item_kind AS "itemKind",
            report.observed_quantity_milli AS "observedQuantityMilli", report.reason, report.state,
            report.review_note AS "reviewNote", report.created_at AS "createdAt", report.reviewed_at AS "reviewedAt",
            reporter.username AS "reportedBy", reviewer.username AS "reviewedBy"
       FROM pos_stock_reports report
       JOIN users reporter ON reporter.id = report.reported_by
       LEFT JOIN users reviewer ON reviewer.id = report.reviewed_by
      WHERE report.tenant_id = $1 AND report.branch_id = $2
      ORDER BY report.created_at DESC LIMIT 100`, [req.tenantId, branchId]
  );
  const { rows: shifts } = await getDb().query(
    `SELECT shift.id, register.name, shift.payload
     FROM pos_shifts shift JOIN pos_registers register ON register.id = shift.register_id
     WHERE register.tenant_id = $1 AND register.branch_id = $2 ORDER BY shift.synced_at DESC LIMIT 50`,
    [req.tenantId, branchId]
  );
  const { rows: returns } = await getDb().query(
    `SELECT entry.id, entry.state, entry.payload, entry.refund_method AS "refundMethod",
            entry.approved_by AS "approvedBy", entry.reviewed_at AS "reviewedAt",
            entry.created_at AS "createdAt", register.name
     FROM pos_returns entry JOIN pos_registers register ON register.id = entry.register_id
     WHERE register.tenant_id = $1 AND register.branch_id = $2 ORDER BY entry.created_at DESC LIMIT 50`,
    [req.tenantId, branchId]
  );
  const { rows: transfers } = await getDb().query(
    `SELECT transfer.id, transfer.source_branch_id AS "sourceBranchId", transfer.target_branch_id AS "targetBranchId",
            source.name AS "sourceBranchName", target.name AS "targetBranchName", transfer.item_id AS "itemId",
            product.name, item.label, transfer.quantity_milli AS "quantityMilli",
            transfer.received_quantity_milli AS "receivedQuantityMilli", transfer.state, transfer.reason,
            transfer.resolution, transfer.created_at AS "createdAt", transfer.received_at AS "receivedAt",
            transfer.resolved_at AS "resolvedAt"
       FROM pos_transfers transfer
       JOIN branches source ON source.tenant_id = transfer.tenant_id AND source.id = transfer.source_branch_id
       JOIN branches target ON target.tenant_id = transfer.tenant_id AND target.id = transfer.target_branch_id
       JOIN catalog_items item ON item.tenant_id = transfer.tenant_id AND item.id = transfer.item_id
       JOIN catalog_products product ON product.tenant_id = item.tenant_id AND product.id = item.product_id
      WHERE transfer.tenant_id = $1 AND (transfer.source_branch_id = $2 OR transfer.target_branch_id = $2)
      ORDER BY transfer.created_at DESC LIMIT 100`, [req.tenantId, branchId]
  );
  res.json({ items, settings, registers, movements, stockReports, shifts, returns, transfers });
}));

router.get('/branches/:branchId/operators', ...account, route(async (req, res) => {
  const { branchId } = req.params;
  await scopedBranch(req.user, branchId);
  const { rows } = await getDb().query(
    `SELECT id, COALESCE(name, username) AS name, role FROM users WHERE tenant_id = $1
       AND (id = $3 OR (branch_id = $2 AND role IN ('staff', 'manager')))
     ORDER BY name`, [req.tenantId, branchId, req.user.id]
  );
  res.json(rows);
}));

router.post('/branches/:branchId/registers', ...account, route(async (req, res) => {
  const name = cleanPosText(req.body?.name);
  if (!name || name.length > 80) throw new PosError(400, 'Enter a register name');
  const register = await pairRegister(req.user, req.params.branchId, name, req.body?.operatorId);
  res.status(201).json(register);
}));

router.patch('/branches/:branchId/registers/:id/revoke', ...account, route(async (req, res) => {
  const { branchId, id } = req.params;
  await scopedBranch(req.user, branchId);
  const result = await getDb().query(
    `UPDATE pos_registers SET revoked_at = COALESCE(revoked_at, now())
     WHERE tenant_id = $1 AND branch_id = $2 AND id = $3`, [req.tenantId, branchId, id]
  );
  if (!result.rowCount) throw new PosError(404, 'Register not found');
  res.json({ revoked: true });
}));

router.put('/branches/:branchId/settings', ...account, route(async (req, res) => {
  const { branchId } = req.params;
  await scopedBranch(req.user, branchId);
  if (req.user.role !== 'owner') throw new PosError(403, 'Only the owner can change POS policies');
  const { discountLimit, partialPayments, crossBranchReturns = false } = req.body || {};
  const upiId = cleanPosText(req.body?.upiId);
  if (!Number.isInteger(discountLimit) || discountLimit < 0 || discountLimit > 100 ||
      typeof partialPayments !== 'boolean' || typeof crossBranchReturns !== 'boolean' ||
      (upiId && (upiId.length > 100 || !/^[\w.-]+@[\w.-]+$/.test(upiId)))) {
    throw new PosError(400, 'Enter a valid discount limit and UPI ID');
  }
  await getDb().query(
    `INSERT INTO pos_branch_settings (tenant_id, branch_id, discount_limit, partial_payments, upi_id, cross_branch_returns)
     VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (tenant_id, branch_id) DO UPDATE SET
     discount_limit=EXCLUDED.discount_limit, partial_payments=EXCLUDED.partial_payments,
     upi_id=EXCLUDED.upi_id, cross_branch_returns=EXCLUDED.cross_branch_returns`,
    [req.tenantId, branchId, discountLimit, partialPayments, upiId, crossBranchReturns]
  );
  res.json({ discountLimit, partialPayments, upiId, crossBranchReturns });
}));

router.post('/branches/:branchId/stock/:itemId', ...account, route(async (req, res) => {
  const { quantityMilli, kind } = req.body || {};
  const reason = cleanPosText(req.body?.reason);
  if (!posQuantity(quantityMilli) || !['delivery', 'count'].includes(kind) ||
      (kind === 'delivery' && quantityMilli === 0) || !reason || reason.length > 300) {
    throw new PosError(400, 'Enter a valid stock quantity and reason');
  }
  res.json(await adjustPosStock(req.user, req.params.branchId, req.params.itemId, quantityMilli, kind, reason));
}));

router.post('/branches/:branchId/transfers', ...account, route(async (req, res) => {
  const sourceBranchId = req.params.branchId;
  const targetBranchId = cleanPosText(req.body?.targetBranchId);
  const itemId = cleanPosText(req.body?.itemId);
  const quantityMilli = req.body?.quantityMilli;
  const reason = cleanPosText(req.body?.reason);
  const requestedId = req.body?.id;
  if (!posId(targetBranchId) || !posId(itemId) || !posQuantity(quantityMilli) || quantityMilli === 0 || !reason || reason.length > 300 ||
      (requestedId !== undefined && !posId(requestedId))) {
    throw new PosError(400, 'Enter a target branch, catalog item, quantity, and reason');
  }
  const result = await getDb().transaction(async (db) => {
    await scopedBranch(req.user, sourceBranchId, db);
    if (sourceBranchId === targetBranchId) throw new PosError(400, 'Source and target branches must differ');
    const target = await db.query('SELECT id FROM branches WHERE tenant_id = $1 AND id = $2', [req.tenantId, targetBranchId]);
    if (!target.rowCount) throw new PosError(404, 'Target branch not found');
    const item = await db.query(
      `SELECT product.kind FROM catalog_items item JOIN catalog_products product
         ON product.tenant_id = item.tenant_id AND product.id = item.product_id
        WHERE item.tenant_id = $1 AND item.id = $2`, [req.tenantId, itemId]
    );
    if (!item.rowCount || item.rows[0].kind === 'service') throw new PosError(400, 'Only stocked catalog items can be transferred');
    if (item.rows[0].kind !== 'measured' && quantityMilli % 1000 !== 0) throw new PosError(400, 'Use a whole unit quantity');
    const id = requestedId || randomUUID();
    const inserted = await db.query(
      `INSERT INTO pos_transfers (id, tenant_id, source_branch_id, target_branch_id, item_id, quantity_milli, state, reason, dispatched_by)
       VALUES ($1,$2,$3,$4,$5,$6,'dispatched',$7,$8)
       ON CONFLICT (id) DO NOTHING RETURNING id`,
      [id, req.tenantId, sourceBranchId, targetBranchId, itemId, quantityMilli, reason, req.user.id]
    );
    if (!inserted.rowCount) {
      const existing = await db.query('SELECT source_branch_id, target_branch_id, item_id, quantity_milli, reason FROM pos_transfers WHERE id = $1 AND tenant_id = $2', [id, req.tenantId]);
      const row = existing.rows[0];
      if (!row || row.source_branch_id !== sourceBranchId || row.target_branch_id !== targetBranchId || row.item_id !== itemId ||
          Number(row.quantity_milli) !== quantityMilli || row.reason !== reason) throw new PosError(409, 'Transfer ID already exists with different details');
      return { id, state: 'dispatched', quantityMilli, receivedQuantityMilli: 0, duplicate: true };
    }
    await recordCatalogMovement(db, { tenantId: req.tenantId, branchId: sourceBranchId, itemId,
      change: -(quantityMilli / 1000), kind: 'transfer_out', reason, actorId: req.user.id });
    return { id, state: 'dispatched', quantityMilli, receivedQuantityMilli: 0, duplicate: false };
  });
  res.status(201).json(result);
}));

router.post('/branches/:branchId/transfers/:transferId/receive', ...account, route(async (req, res) => {
  const targetBranchId = req.params.branchId;
  const transferId = req.params.transferId;
  const receivedQuantityMilli = req.body?.receivedQuantityMilli;
  const reason = cleanPosText(req.body?.reason);
  if (!posId(transferId) || !posQuantity(receivedQuantityMilli) || receivedQuantityMilli === 0 || reason.length > 300) {
    throw new PosError(400, 'Enter a valid received quantity');
  }
  const payload = { receivedQuantityMilli, reason };
  const result = await getDb().transaction(async (db) => {
    await scopedBranch(req.user, targetBranchId, db);
    const current = await db.query('SELECT * FROM pos_transfers WHERE id = $1 AND tenant_id = $2 AND target_branch_id = $3 FOR UPDATE', [transferId, req.tenantId, targetBranchId]);
    if (!current.rowCount) throw new PosError(404, 'Transfer not found');
    const transfer = current.rows[0];
    if (transfer.state !== 'dispatched') {
      const savedPayload = transfer.receive_payload || {};
      if (Number(savedPayload.receivedQuantityMilli) === receivedQuantityMilli && String(savedPayload.reason || '') === reason) {
        return { id: transfer.id, state: transfer.state, duplicate: true, receivedQuantityMilli: Number(transfer.received_quantity_milli) };
      }
      throw new PosError(409, 'Transfer receipt already exists with different details');
    }
    if (receivedQuantityMilli > Number(transfer.quantity_milli)) throw new PosError(400, 'Received quantity exceeds dispatched quantity');
    if (receivedQuantityMilli !== Number(transfer.quantity_milli) && !reason) throw new PosError(400, 'Record a reason for the transfer discrepancy');
    const item = await db.query('SELECT product.kind, product.name FROM catalog_items item JOIN catalog_products product ON product.tenant_id = item.tenant_id AND product.id = item.product_id WHERE item.tenant_id = $1 AND item.id = $2', [req.tenantId, transfer.item_id]);
    if (!item.rowCount || item.rows[0].kind === 'service') throw new PosError(400, 'Transferred item is no longer stockable');
    if (item.rows[0].kind !== 'measured' && receivedQuantityMilli % 1000 !== 0) throw new PosError(400, 'Use a whole unit quantity');
    await recordCatalogMovement(db, { tenantId: req.tenantId, branchId: targetBranchId, itemId: transfer.item_id,
      change: receivedQuantityMilli / 1000, kind: 'transfer_in', reason: reason || 'Transfer received', actorId: req.user.id });
    const state = receivedQuantityMilli === Number(transfer.quantity_milli) ? 'received' : 'disputed';
    await db.query(
      `UPDATE pos_transfers SET received_quantity_milli = $1, state = $2, reason = CASE WHEN $3 <> '' THEN $3 ELSE reason END,
          received_by = $4, received_at = now(), receive_payload = $5::jsonb WHERE id = $6`,
      [receivedQuantityMilli, state, reason, req.user.id, JSON.stringify(payload), transferId]
    );
    return { id: transfer.id, state, duplicate: false, receivedQuantityMilli };
  });
  res.json(result);
}));

router.post('/branches/:branchId/transfers/:transferId/resolve', ...account, route(async (req, res) => {
  const targetBranchId = req.params.branchId;
  const transferId = req.params.transferId;
  const resolution = cleanPosText(req.body?.resolution);
  const reason = cleanPosText(req.body?.reason);
  if (!posId(transferId) || !['shortage_accepted', 'write_off'].includes(resolution) || !reason || reason.length > 300) {
    throw new PosError(400, 'Choose a discrepancy resolution and reason');
  }
  await scopedBranch(req.user, targetBranchId);
  const result = await getDb().query(
    `UPDATE pos_transfers SET state = 'resolved', resolution = $1, reason = $2, resolved_by = $3, resolved_at = now()
      WHERE id = $4 AND tenant_id = $5 AND target_branch_id = $6 AND state = 'disputed' RETURNING id, state, resolution`,
    [resolution, reason, req.user.id, transferId, req.tenantId, targetBranchId]
  );
  if (!result.rowCount) throw new PosError(409, 'Transfer is not awaiting discrepancy resolution');
  res.json(result.rows[0]);
}));

router.get('/register/snapshot', route(async (req, res) => {
  const register = await authenticateRegister(req.headers.authorization);
  res.set('Cache-Control', 'no-store');
  res.json(await registerSnapshot(register));
}));

router.get('/register/status', route(async (req, res) => {
  await authenticateRegister(req.headers.authorization);
  res.json({ ready: true });
}));

router.post('/register/sales', route(async (req, res) => {
  const register = await authenticateRegister(req.headers.authorization);
  res.json(await syncPosSale(register, req.body));
}));

router.post('/register/return-requests', route(async (req, res) => {
  const register = await authenticateRegister(req.headers.authorization);
  const id = req.body?.id;
  const receiptNumber = cleanPosText(req.body?.receiptNumber);
  const reason = cleanPosText(req.body?.reason);
  if (!posId(id) || receiptNumber.length > 100 || !reason || reason.length > 300) {
    throw new PosError(400, 'Enter a return reason and a valid receipt number if available');
  }
  // Cross-branch returns are an owner-controlled branch policy. A request for
  // a receipt from another branch is saved for review only when the current
  // branch explicitly enables the policy; it never issues an offline refund.
  if (receiptNumber) {
    const source = await getDb().query(
      `SELECT tenant_id AS "tenantId", branch_id AS "branchId" FROM invoices
       WHERE invoice_number = $1 LIMIT 1`,
      [receiptNumber]
    );
    if (source.rowCount && source.rows[0].tenantId !== register.tenant_id) {
      throw new PosError(403, 'Receipt belongs to another organization');
    }
    if (source.rowCount && source.rows[0].branchId !== register.branch_id) {
      const policy = await getDb().query(
        'SELECT cross_branch_returns AS "crossBranchReturns" FROM pos_branch_settings WHERE tenant_id = $1 AND branch_id = $2',
        [register.tenant_id, register.branch_id]
      );
      if (!policy.rows[0]?.crossBranchReturns) {
        throw new PosError(403, 'Cross-branch returns are disabled for this branch');
      }
    }
  }
  const result = await getDb().query(
    `INSERT INTO pos_returns (id,register_id,state,payload) VALUES ($1,$2,'review',$3)
     ON CONFLICT (id) DO UPDATE SET id = EXCLUDED.id
     WHERE pos_returns.register_id = EXCLUDED.register_id AND pos_returns.payload = EXCLUDED.payload
     RETURNING id`, [id, register.id, JSON.stringify({ id, receiptNumber, reason })]
  );
  if (!result.rowCount) throw new PosError(409, 'Return ID already exists with different details');
  res.json({ id });
}));

router.post('/register/stock-reports', route(async (req, res) => {
  const register = await authenticateRegister(req.headers.authorization);
  const id = req.body?.id;
  const itemId = cleanPosText(req.body?.itemId);
  const reason = cleanPosText(req.body?.reason);
  const observedQuantityMilli = req.body?.observedQuantityMilli ?? null;
  if (!posId(id) || !itemId || !reason || reason.length > 300 ||
      (observedQuantityMilli !== null && !posQuantity(observedQuantityMilli))) {
    throw new PosError(400, 'Enter a stock item, reason, and valid observed quantity');
  }
  const item = itemId.startsWith('inventory:')
    ? await getDb().query(
      `SELECT name, 'inventory' AS kind FROM inventory
        WHERE tenant_id = $1 AND branch_id = $2 AND id = $3`,
      [register.tenant_id, register.branch_id, itemId.slice('inventory:'.length)])
    : await getDb().query(
      `SELECT COALESCE(product.name, item.label) AS name, product.kind AS kind
         FROM catalog_items item JOIN catalog_products product
           ON product.tenant_id = item.tenant_id AND product.id = item.product_id
        WHERE item.tenant_id = $1 AND item.id = $2`,
      [register.tenant_id, itemId]);
  if (!item.rowCount || item.rows[0].kind === 'service') throw new PosError(404, 'Stock item not found');
  if (item.rows[0].kind !== 'measured' && item.rows[0].kind !== 'inventory' &&
      observedQuantityMilli !== null && observedQuantityMilli % 1000 !== 0) {
    throw new PosError(400, 'Use a whole unit observed quantity');
  }
  const result = await getDb().query(
    `INSERT INTO pos_stock_reports
       (id, tenant_id, branch_id, register_id, item_id, item_name, item_kind, observed_quantity_milli, reason, reported_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
     ON CONFLICT (id) DO NOTHING RETURNING id`,
    [id, register.tenant_id, register.branch_id, register.id, itemId, item.rows[0].name,
      item.rows[0].kind, observedQuantityMilli, reason, register.operator_id]
  );
  if (result.rowCount) return res.status(201).json({ id, duplicate: false });
  const existing = await getDb().query(
    `SELECT register_id, item_id, observed_quantity_milli, reason
       FROM pos_stock_reports WHERE id = $1 AND tenant_id = $2`, [id, register.tenant_id]
  );
  const row = existing.rows[0];
  if (!row || row.register_id !== register.id || row.item_id !== itemId ||
      Number(row.observed_quantity_milli ?? 0) !== Number(observedQuantityMilli ?? 0) || row.reason !== reason) {
    throw new PosError(409, 'Stock report ID already exists with different details');
  }
  res.json({ id, duplicate: true });
}));

router.patch('/branches/:branchId/stock-reports/:reportId', ...account, route(async (req, res) => {
  const { branchId, reportId } = req.params;
  if (!posId(reportId)) throw new PosError(400, 'Invalid stock report ID');
  await scopedBranch(req.user, branchId);
  const state = req.body?.state;
  const note = cleanPosText(req.body?.note);
  if (!['resolved', 'rejected'].includes(state) || !note || note.length > 300) {
    throw new PosError(400, 'Enter a resolution state and note');
  }
  const result = await getDb().query(
    `UPDATE pos_stock_reports
        SET state = $1, review_note = $2, reviewed_by = $3, reviewed_at = now()
      WHERE id = $4 AND tenant_id = $5 AND branch_id = $6 AND state = 'open'
      RETURNING id, state, review_note AS "reviewNote"`,
    [state, note, req.user.id, reportId, req.tenantId, branchId]
  );
  if (!result.rowCount) {
    const existing = await getDb().query(
      'SELECT id, state FROM pos_stock_reports WHERE id = $1 AND tenant_id = $2 AND branch_id = $3',
      [reportId, req.tenantId, branchId]
    );
    if (!existing.rowCount) throw new PosError(404, 'Stock report not found');
    throw new PosError(409, 'Stock report was already reviewed');
  }
  res.json(result.rows[0]);
}));

router.post('/branches/:branchId/returns/:returnId/approve', ...account, route(async (req, res) => {
  const { branchId, returnId } = req.params;
  if (!posId(returnId)) throw new PosError(400, 'Invalid return ID');
  await scopedBranch(req.user, branchId);
  const quantityMilli = req.body?.quantityMilli;
  const itemId = cleanPosText(req.body?.itemId);
  const reason = cleanPosText(req.body?.reason);
  const refundMethod = req.body?.refundMethod;
  const sellable = req.body?.sellable !== false;
  if (!itemId || !posQuantity(quantityMilli) || quantityMilli === 0 ||
      !['cash', 'upi'].includes(refundMethod) || !reason || reason.length > 300 ||
      (refundMethod === 'upi' && req.body?.upiVerified !== true)) {
    throw new PosError(400, 'Enter a valid item, quantity, reason, and verified refund method');
  }

  const result = await getDb().transaction(async (db) => {
    const pending = await db.query(
      `SELECT entry.id, entry.state, entry.payload, register.branch_id AS "targetBranchId",
              register.tenant_id AS "tenantId"
         FROM pos_returns entry JOIN pos_registers register ON register.id = entry.register_id
        WHERE entry.id = $1 AND register.tenant_id = $2 AND register.branch_id = $3
        FOR UPDATE`, [returnId, req.tenantId, branchId]
    );
    if (!pending.rowCount) throw new PosError(404, 'Return request not found');
    if (pending.rows[0].state !== 'review') throw new PosError(409, 'Return request was already reviewed');
    let requestPayload;
    try { requestPayload = pending.rows[0].payload || {}; } catch { throw new PosError(400, 'Return request is malformed'); }
    const receiptNumber = cleanPosText(requestPayload.receiptNumber);
    if (!receiptNumber) throw new PosError(400, 'A receipt is required before approving this return');

    const source = await db.query(
      `SELECT sale.id AS "saleId", sale.payload AS "salePayload", invoice.branch_id AS "sourceBranchId",
              invoice.customer_id AS "customerId", invoice.customer_name AS "customerName"
         FROM pos_sales sale JOIN invoices invoice ON invoice.id = sale.invoice_id
        WHERE invoice.tenant_id = $1 AND invoice.invoice_number = $2
        LIMIT 1`, [req.tenantId, receiptNumber]
    );
    if (!source.rowCount) throw new PosError(404, 'Original receipt was not found');
    const sale = source.rows[0];
    if (sale.sourceBranchId !== branchId) {
      const policy = await db.query(
        'SELECT cross_branch_returns AS "crossBranchReturns" FROM pos_branch_settings WHERE tenant_id = $1 AND branch_id = $2',
        [req.tenantId, branchId]
      );
      if (!policy.rows[0]?.crossBranchReturns) throw new PosError(403, 'Cross-branch returns are disabled for this branch');
      if (itemId.startsWith('inventory:')) throw new PosError(400, 'Cross-branch returns require a catalog item');
    }
    const salePayload = sale.salePayload || {};
    const rawLine = Array.isArray(salePayload.lines) ? salePayload.lines.find((line) => line.itemId === itemId) : null;
    if (!rawLine) throw new PosError(400, 'The item was not on the original receipt');
    if (!Number.isSafeInteger(rawLine.quantityMilli) || rawLine.quantityMilli <= 0 ||
        !Number.isSafeInteger(rawLine.quantityMilli) || quantityMilli > rawLine.quantityMilli) {
      throw new PosError(400, 'Return quantity exceeds the original quantity');
    }
    const quoteText = typeof rawLine.quote === 'string' ? rawLine.quote.split('.')[0] : '';
    let quote;
    try { quote = JSON.parse(Buffer.from(quoteText, 'base64url').toString('utf8')); } catch { throw new PosError(400, 'Original receipt item is malformed'); }
    if (quote.id !== itemId || !Number.isSafeInteger(quote.priceMinor) || quote.priceMinor < 0) {
      throw new PosError(400, 'Original receipt item is invalid');
    }
    if (quote.itemKind !== 'measured' && quantityMilli % 1000 !== 0) throw new PosError(400, 'Use a whole unit quantity');

    const existing = await db.query(
      `SELECT payload FROM pos_returns WHERE sale_id = $1 AND state IN ('cash_refunded', 'upi_refunded', 'credit_issued') AND id <> $2`,
      [sale.saleId, returnId]
    );
    const alreadyReturned = existing.rows.reduce((total, row) => {
      const payload = row.payload || {};
      return total + (payload.itemId === itemId && Number.isSafeInteger(payload.quantityMilli) ? payload.quantityMilli : 0);
    }, 0);
    if (alreadyReturned + quantityMilli > rawLine.quantityMilli) throw new PosError(409, 'This receipt quantity was already refunded');

    const lines = Array.isArray(salePayload.lines) ? salePayload.lines : [];
    let preceding = 0;
    let lineGross = 0;
    let linePreceding = 0;
    for (const line of lines) {
      let parsed;
      try { parsed = JSON.parse(Buffer.from(String(line.quote).split('.')[0], 'base64url').toString('utf8')); } catch { throw new PosError(400, 'Original receipt is malformed'); }
      const gross = round(BigInt(parsed.priceMinor) * BigInt(line.quantityMilli), 1000n);
      if (line.itemId === itemId) { lineGross = gross; linePreceding = preceding; }
      preceding += gross;
    }
    const discountPercent = Number.isInteger(salePayload.discountPercent) ? salePayload.discountPercent : 0;
    const lineNet = lineGross - round(BigInt(linePreceding + lineGross) * BigInt(discountPercent), 100n) +
      round(BigInt(linePreceding) * BigInt(discountPercent), 100n);
    const refundMinor = round(BigInt(lineNet) * BigInt(quantityMilli), BigInt(rawLine.quantityMilli));
    if (!Number.isSafeInteger(refundMinor) || refundMinor <= 0) throw new PosError(400, 'Refund amount is invalid');
    const sourcePaid = refundMethod === 'cash' ? Number(salePayload.cashMinor) : Number(salePayload.upiMinor);
    if (!Number.isSafeInteger(sourcePaid) || sourcePaid < refundMinor) {
      throw new PosError(400, `The original sale does not have enough ${refundMethod.toUpperCase()} payment for this refund`);
    }

    const creditInvoiceId = randomUUID();
    const creditNumber = 'RET-' + returnId.toUpperCase();
    const now = new Date();
    await db.query(
      `INSERT INTO invoices (id,tenant_id,branch_id,invoice_number,customer_id,customer_name,amount,status,items,
        subtotal,tax_amount,total_amount,paid_amount,outstanding_amount,issue_date,due_date,created_at,updated_at,currency,is_recurring,notes)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'paid',$8,$7,0,$7,$7,0,$9,$9,$9,now(),'INR',false,$10)`,
      [creditInvoiceId, req.tenantId, branchId, creditNumber, sale.customerId || null, sale.customerName || 'Walk-in',
        -refundMinor / 100, JSON.stringify([{ description: quote.name || itemId, quantity: -quantityMilli / 1000,
          rate: quote.priceMinor / 100, amount: -refundMinor / 100 }]), now, 'Approved return against ' + receiptNumber + ': ' + reason]
    );
    await db.query(
      `INSERT INTO payments (id,invoice_id,invoice_number,customer_id,customer_name,tenant_id,branch_id,amount,method,payment_date,created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$10)`,
      [randomUUID(), creditInvoiceId, creditNumber, sale.customerId || null, sale.customerName || 'Walk-in',
        req.tenantId, branchId, -refundMinor / 100, refundMethod, now]
    );
    if (sellable) {
      await recordReturnMovement(db, { tenantId: req.tenantId, branchId, itemId, name: quote.name || itemId,
        itemKind: quote.itemKind, quantityMilli, reason, actorId: req.user.id, saleId: sale.saleId });
    }
    const payload = { ...requestPayload, itemId, quantityMilli, sellable, cashMinor: refundMinor,
      refundMethod, sourceBranchId: sale.sourceBranchId, reason, approvedAt: now.toISOString() };
    const state = refundMethod === 'cash' ? 'cash_refunded' : 'upi_refunded';
    await db.query(
      `UPDATE pos_returns SET sale_id = $1, credit_invoice_id = $2, state = $3, payload = $4,
          approved_by = $5, reviewed_at = $6, refund_method = $7 WHERE id = $8`,
      [sale.saleId, creditInvoiceId, state, JSON.stringify(payload), req.user.id, now, refundMethod, returnId]
    );
    return { id: returnId, saleId: sale.saleId, creditInvoiceId, state, refundMinor };
  });
  res.json(result);
}));

router.post('/register/shifts', route(async (req, res) => {
  const register = await authenticateRegister(req.headers.authorization);
  const shift = req.body;
  const started = new Date(shift?.opened);
  const ended = new Date(shift?.closed);
  const refunds = shift?.cashRefundsMinor ?? 0;
  if (!posId(shift?.id) || !posMoney(shift.openingMinor) || !posMoney(shift.countedMinor) || !posMoney(refunds) ||
      !posMoney(shift.cashSalesMinor) || !posMoney(shift.upiSalesMinor) ||
      !Number.isSafeInteger(shift.cashAdjustmentsMinor) || Math.abs(shift.cashAdjustmentsMinor) > 2147483647 ||
      !Number.isFinite(started.getTime()) || !Number.isFinite(ended.getTime()) || ended < started ||
      (shift.openingMinor + shift.cashAdjustmentsMinor + shift.cashSalesMinor - refunds !== shift.countedMinor &&
        !cleanPosText(shift.reason))) throw new PosError(400, 'Invalid shift report');
  const payload = JSON.stringify(shift);
  const result = await getDb().query(
    `INSERT INTO pos_shifts (id, register_id, payload) VALUES ($1,$2,$3)
     ON CONFLICT (id) DO UPDATE SET id = EXCLUDED.id
     WHERE pos_shifts.register_id = EXCLUDED.register_id AND pos_shifts.payload = EXCLUDED.payload
     RETURNING id`, [shift.id, register.id, payload]
  );
  if (!result.rowCount) throw new PosError(409, 'Shift ID already exists with different details');
  res.json({ id: shift.id });
}));

router.use((error, _req, res, _next) => {
  if (error instanceof PosError) return res.status(error.status).json({ error: error.message });
  console.error('POS request failed:', error);
  res.status(500).json({ error: 'POS request failed' });
});

export default router;
