import express from 'express';
import { authenticateToken, requireTenantAccess } from '../middleware/auth.js';
import { getDb } from '../models/db.js';

const router = express.Router();

const asNumber = (value) => Number(value || 0);

function branchScope(req, tenantId) {
  if (req.user.tenantId !== tenantId) return { error: { status: 403, message: 'Access denied' } };
  const requested = typeof req.query.branchId === 'string' && req.query.branchId ? req.query.branchId : null;
  if (req.user.role === 'manager' || req.user.role === 'staff') {
    if (requested && requested !== req.user.branchId) return { error: { status: 403, message: 'Access denied' } };
    return { branchId: req.user.branchId };
  }
  return { branchId: requested };
}

async function getPosAwareBranchStats(tenantId, branchId, db) {
  const result = await db.query(
    `WITH invoice_stats AS (
       SELECT branch_id,
              COALESCE(SUM(ROUND(COALESCE(total_amount, amount)::numeric, 2)), 0) AS total_revenue,
              COALESCE(SUM(CASE WHEN status = 'paid' THEN ROUND(COALESCE(total_amount, amount)::numeric, 2) ELSE 0 END), 0) AS paid_revenue,
              COALESCE(SUM(CASE WHEN status = 'pending' THEN ROUND(COALESCE(total_amount, amount)::numeric, 2) ELSE 0 END), 0) AS pending_revenue,
              COALESCE(SUM(CASE WHEN status = 'overdue' THEN ROUND(COALESCE(total_amount, amount)::numeric, 2) ELSE 0 END), 0) AS overdue_revenue,
              COUNT(*)::int AS invoice_count,
              COUNT(DISTINCT COALESCE(customer_id::text, NULLIF(customer_name, '')))::int AS customer_count
         FROM invoices
        WHERE tenant_id = $1 AND ($2::uuid IS NULL OR branch_id = $2::uuid)
        GROUP BY branch_id
     ), pos_sales AS (
       SELECT register.branch_id,
              COUNT(sale.id)::int AS pos_sale_count,
              COALESCE(SUM(ROUND(COALESCE(invoice.total_amount, invoice.amount)::numeric, 2)), 0) AS pos_sales_revenue,
              COALESCE(SUM(ROUND(payment.amount::numeric, 2)), 0) AS pos_payment_total,
              COALESCE(SUM(CASE WHEN payment.method = 'cash' THEN ROUND(payment.amount::numeric, 2) ELSE 0 END), 0) AS pos_cash_total,
              COALESCE(SUM(CASE WHEN payment.method = 'upi' THEN ROUND(payment.amount::numeric, 2) ELSE 0 END), 0) AS pos_upi_total
         FROM pos_sales sale
         JOIN pos_registers register ON register.id = sale.register_id
         JOIN invoices invoice ON invoice.id = sale.invoice_id
         LEFT JOIN payments payment ON payment.invoice_id = invoice.id
        WHERE register.tenant_id = $1 AND ($2::uuid IS NULL OR register.branch_id = $2::uuid)
        GROUP BY register.branch_id
     ), pos_returns AS (
       SELECT register.branch_id,
              COUNT(entry.id)::int AS pos_return_count,
              COALESCE(SUM(CASE WHEN entry.state IN ('cash_refunded', 'upi_refunded', 'credit_issued') THEN ABS(ROUND(COALESCE(invoice.total_amount, invoice.amount, 0)::numeric, 2)) ELSE 0 END), 0) AS pos_refund_total
         FROM pos_returns entry
         JOIN pos_registers register ON register.id = entry.register_id
         LEFT JOIN invoices invoice ON invoice.id = entry.credit_invoice_id
        WHERE register.tenant_id = $1 AND ($2::uuid IS NULL OR register.branch_id = $2::uuid)
        GROUP BY register.branch_id
     ), movements AS (
       SELECT branch_id,
              COUNT(*)::int AS stock_movement_count,
              COUNT(*) FILTER (WHERE needs_review)::int AS stock_review_count
         FROM pos_stock_movements
        WHERE tenant_id = $1 AND ($2::uuid IS NULL OR branch_id = $2::uuid)
        GROUP BY branch_id
     ), legacy_inventory AS (
       SELECT branch_id,
              COUNT(*)::int AS legacy_inventory_item_count,
              COALESCE(SUM(quantity), 0) AS legacy_inventory_quantity,
              COALESCE(SUM(quantity * selling_price), 0) AS legacy_inventory_value
         FROM inventory
        WHERE tenant_id = $1 AND branch_id IS NOT NULL
          AND ($2::uuid IS NULL OR branch_id = $2::uuid)
        GROUP BY branch_id
     ), catalog_stock AS (
       SELECT stock.branch_id,
              COUNT(*) FILTER (WHERE stock.quantity <> 0)::int AS catalog_stock_item_count,
              COALESCE(SUM(stock.quantity), 0) AS catalog_stock_quantity,
              COALESCE(SUM(stock.quantity * COALESCE(price.price_minor, item.default_price_minor) / 100.0), 0) AS catalog_stock_value
         FROM pos_branch_stock stock
         JOIN catalog_items item
           ON item.tenant_id = stock.tenant_id AND item.id = stock.item_id
         LEFT JOIN catalog_branch_prices price
           ON price.tenant_id = stock.tenant_id
          AND price.branch_id = stock.branch_id
          AND price.item_id = stock.item_id
        WHERE stock.tenant_id = $1 AND ($2::uuid IS NULL OR stock.branch_id = $2::uuid)
        GROUP BY stock.branch_id
     ), shifts AS (
       SELECT register.branch_id,
              COUNT(shift.id)::int AS closed_shift_count,
              COUNT(*) FILTER (WHERE
                COALESCE((shift.payload->>'countedMinor')::numeric, 0) <>
                COALESCE((shift.payload->>'openingMinor')::numeric, 0) +
                COALESCE((shift.payload->>'cashAdjustmentsMinor')::numeric, 0) +
                COALESCE((shift.payload->>'cashSalesMinor')::numeric, 0) -
                COALESCE((shift.payload->>'cashRefundsMinor')::numeric, 0)
              )::int AS shift_difference_count
         FROM pos_shifts shift
         JOIN pos_registers register ON register.id = shift.register_id
        WHERE register.tenant_id = $1 AND ($2::uuid IS NULL OR register.branch_id = $2::uuid)
        GROUP BY register.branch_id
     )
     SELECT branch.id AS "branchId", branch.name AS "branchName", branch.type AS "branchType",
            COALESCE(invoice_stats.total_revenue, 0) AS "totalRevenue",
            COALESCE(invoice_stats.paid_revenue, 0) AS "paidRevenue",
            COALESCE(invoice_stats.pending_revenue, 0) AS "pendingRevenue",
            COALESCE(invoice_stats.overdue_revenue, 0) AS "overdueRevenue",
            COALESCE(invoice_stats.invoice_count, 0)::int AS "invoiceCount",
            COALESCE(invoice_stats.customer_count, 0)::int AS "customerCount",
            COALESCE(pos_sales.pos_sale_count, 0)::int AS "posSaleCount",
            COALESCE(pos_sales.pos_sales_revenue, 0) AS "posSalesRevenue",
            COALESCE(pos_sales.pos_payment_total, 0) AS "posPaymentTotal",
            COALESCE(pos_sales.pos_cash_total, 0) AS "posCashTotal",
            COALESCE(pos_sales.pos_upi_total, 0) AS "posUpiTotal",
            COALESCE(pos_returns.pos_return_count, 0)::int AS "posReturnCount",
            COALESCE(pos_returns.pos_refund_total, 0) AS "posRefundTotal",
            COALESCE(movements.stock_movement_count, 0)::int AS "stockMovementCount",
            COALESCE(movements.stock_review_count, 0)::int AS "stockReviewCount",
            COALESCE(legacy_inventory.legacy_inventory_item_count, 0)::int AS "legacyInventoryItemCount",
            COALESCE(legacy_inventory.legacy_inventory_quantity, 0) AS "legacyInventoryQuantity",
            COALESCE(legacy_inventory.legacy_inventory_value, 0) AS "legacyInventoryValue",
            COALESCE(catalog_stock.catalog_stock_item_count, 0)::int AS "catalogStockItemCount",
            COALESCE(catalog_stock.catalog_stock_quantity, 0) AS "catalogStockQuantity",
            COALESCE(catalog_stock.catalog_stock_value, 0) AS "catalogStockValue",
            COALESCE(shifts.closed_shift_count, 0)::int AS "closedShiftCount",
            COALESCE(shifts.shift_difference_count, 0)::int AS "shiftDifferenceCount"
       FROM branches branch
       LEFT JOIN invoice_stats ON invoice_stats.branch_id = branch.id
       LEFT JOIN pos_sales ON pos_sales.branch_id = branch.id
       LEFT JOIN pos_returns ON pos_returns.branch_id = branch.id
       LEFT JOIN movements ON movements.branch_id = branch.id
      LEFT JOIN legacy_inventory ON legacy_inventory.branch_id = branch.id
      LEFT JOIN catalog_stock ON catalog_stock.branch_id = branch.id
       LEFT JOIN shifts ON shifts.branch_id = branch.id
      WHERE branch.tenant_id = $1 AND ($2::uuid IS NULL OR branch.id = $2::uuid)
      ORDER BY branch.name`, [tenantId, branchId]
  );
  return result.rows.map((row) => {
    const totalRevenue = asNumber(row.totalRevenue);
    return {
      ...row,
      totalRevenue,
      paidRevenue: asNumber(row.paidRevenue),
      pendingRevenue: asNumber(row.pendingRevenue),
      overdueRevenue: asNumber(row.overdueRevenue),
      posSalesRevenue: asNumber(row.posSalesRevenue),
      posPaymentTotal: asNumber(row.posPaymentTotal),
      posCashTotal: asNumber(row.posCashTotal),
      posUpiTotal: asNumber(row.posUpiTotal),
      posRefundTotal: asNumber(row.posRefundTotal),
      legacyInventoryQuantity: asNumber(row.legacyInventoryQuantity),
      legacyInventoryValue: asNumber(row.legacyInventoryValue),
      catalogStockQuantity: asNumber(row.catalogStockQuantity),
      catalogStockValue: asNumber(row.catalogStockValue),
      posNetRevenue: asNumber(row.posSalesRevenue) - asNumber(row.posRefundTotal),
      avgInvoiceValue: row.invoiceCount > 0 ? totalRevenue / Number(row.invoiceCount) : 0,
      reconciliation: {
        revenueDifference: asNumber(row.posSalesRevenue) - asNumber(row.posPaymentTotal),
        billingDifference: totalRevenue - (asNumber(row.posSalesRevenue) - asNumber(row.posRefundTotal)),
        legacyRevenue: totalRevenue - asNumber(row.posSalesRevenue),
        inventoryValueDifference: asNumber(row.legacyInventoryValue) - asNumber(row.catalogStockValue),
        stockReviewCount: Number(row.stockReviewCount),
        shiftDifferenceCount: Number(row.shiftDifferenceCount)
      }
    };
  });
}

// Shared POS/billing/inventory reconciliation feed for dashboard and analytics.
router.get('/pos-summary/:tenantId', authenticateToken, requireTenantAccess, async (req, res) => {
  const { tenantId } = req.params;
  const scope = branchScope(req, tenantId);
  if (scope.error) return res.status(scope.error.status).json({ error: scope.error.message });
  try {
    const branches = await getPosAwareBranchStats(tenantId, scope.branchId ?? null, getDb());
    const totals = branches.reduce((acc, branch) => {
      for (const key of ['totalRevenue', 'paidRevenue', 'pendingRevenue', 'overdueRevenue', 'posSalesRevenue', 'posPaymentTotal', 'posCashTotal', 'posUpiTotal', 'posRefundTotal', 'posNetRevenue', 'legacyInventoryQuantity', 'legacyInventoryValue', 'catalogStockQuantity', 'catalogStockValue']) acc[key] += branch[key];
      for (const key of ['invoiceCount', 'customerCount', 'posSaleCount', 'posReturnCount', 'stockMovementCount', 'stockReviewCount', 'legacyInventoryItemCount', 'catalogStockItemCount', 'closedShiftCount', 'shiftDifferenceCount']) acc[key] += Number(branch[key]);
      return acc;
    }, { totalRevenue: 0, paidRevenue: 0, pendingRevenue: 0, overdueRevenue: 0, posSalesRevenue: 0, posPaymentTotal: 0, posCashTotal: 0, posUpiTotal: 0, posRefundTotal: 0, posNetRevenue: 0, legacyInventoryQuantity: 0, legacyInventoryValue: 0, catalogStockQuantity: 0, catalogStockValue: 0, invoiceCount: 0, customerCount: 0, posSaleCount: 0, posReturnCount: 0, stockMovementCount: 0, stockReviewCount: 0, legacyInventoryItemCount: 0, catalogStockItemCount: 0, closedShiftCount: 0, shiftDifferenceCount: 0 });
    totals.reconciliation = {
      revenueDifference: totals.posSalesRevenue - totals.posPaymentTotal,
      billingDifference: totals.totalRevenue - totals.posNetRevenue,
      legacyRevenue: totals.totalRevenue - totals.posSalesRevenue,
      inventoryValueDifference: totals.legacyInventoryValue - totals.catalogStockValue,
      stockReviewCount: totals.stockReviewCount,
      shiftDifferenceCount: totals.shiftDifferenceCount
    };
    res.json({ branches, totals });
  } catch (error) {
    console.error('POS summary API error:', error);
    res.status(500).json({ error: 'Failed to fetch POS summary' });
  }
});

// Owner Dashboard - Aggregate stats for all branches
router.get('/dashboard/:tenantId', authenticateToken, async (req, res) => {
  const { tenantId } = req.params;
  const db = getDb();
  
  try {
    // Get branch-level stats
    const branchStats = await db.all(
      `SELECT 
        b.id as "branchId",
        b.name as "branchName",
        b.type as "branchType",
        COALESCE(SUM(i.total_amount), 0) as "totalRevenue",
        COALESCE(SUM(CASE WHEN i.status = 'paid' THEN i.total_amount ELSE 0 END), 0) as "paidRevenue",
        COALESCE(SUM(CASE WHEN i.status = 'pending' THEN i.total_amount ELSE 0 END), 0) as "pendingRevenue",
        COALESCE(SUM(CASE WHEN i.status = 'overdue' THEN i.total_amount ELSE 0 END), 0) as "overdueRevenue",
        COUNT(DISTINCT i.id) as "invoiceCount",
        COUNT(DISTINCT i.customer_name) as "customerCount"
       FROM branches b
       LEFT JOIN invoices i ON b.id = i.branch_id AND i.tenant_id = ?
       WHERE b.tenant_id = ?
       GROUP BY b.id, b.name, b.type`,
      [tenantId, tenantId]
    );

    // Calculate averages
    const branches = branchStats.map(branch => ({
      ...branch,
      avgInvoiceValue: branch.invoiceCount > 0 
        ? branch.totalRevenue / branch.invoiceCount 
        : 0
    }));

    // Calculate totals
    const totals = branches.reduce((acc, branch) => ({
      totalRevenue: acc.totalRevenue + branch.totalRevenue,
      paidRevenue: acc.paidRevenue + branch.paidRevenue,
      pendingRevenue: acc.pendingRevenue + branch.pendingRevenue,
      overdueRevenue: acc.overdueRevenue + branch.overdueRevenue,
      totalInvoices: acc.totalInvoices + branch.invoiceCount,
      totalCustomers: acc.totalCustomers + branch.customerCount
    }), {
      totalRevenue: 0,
      paidRevenue: 0,
      pendingRevenue: 0,
      overdueRevenue: 0,
      totalInvoices: 0,
      totalCustomers: 0
    });

    res.json({ branches, totals });
  } catch (error) {
    console.error('Dashboard API error:', error);
    res.status(500).json({ error: 'Failed to fetch dashboard data' });
  }
});


// Revenue by branch for a tenant
router.get('/revenue-by-branch/:tenantId', authenticateToken, async (req, res) => {
  const { tenantId } = req.params;
  const db = getDb();
  const rows = await db.all(
    `SELECT branch_id, SUM(amount) as totalRevenue, COUNT(*) as invoiceCount, b.name as branchName
     FROM invoices i
     LEFT JOIN branches b ON i.branch_id = b.id
     WHERE i.tenant_id = $1
     GROUP BY i.branch_id, b.name`,
    [tenantId]
  );
  res.json(rows);
});

// Total invoices for a tenant
router.get('/total-invoices/:tenantId', authenticateToken, async (req, res) => {
  const { tenantId } = req.params;
  const db = getDb();
  const row = await db.get(
    `SELECT COUNT(*) as totalInvoices FROM invoices WHERE tenant_id = $1`,
    [tenantId]
  );
  res.json(row);
});

// Customer count for a tenant
router.get('/customer-count/:tenantId', authenticateToken, async (req, res) => {
  const { tenantId } = req.params;
  const db = getDb();
  const row = await db.get(
    `SELECT COUNT(DISTINCT customer_name) as customerCount FROM invoices WHERE tenant_id = $1`,
    [tenantId]
  );
  res.json(row);
});

// Overdue revenue for a tenant
router.get('/overdue-revenue/:tenantId', authenticateToken, async (req, res) => {
  const { tenantId } = req.params;
  const db = getDb();
  const row = await db.get(
    `SELECT SUM(amount) as overdueRevenue FROM invoices WHERE tenant_id = $1 AND status = 'overdue'`,
    [tenantId]
  );
  res.json(row);
});

// Pending revenue for a tenant
router.get('/pending-revenue/:tenantId', authenticateToken, async (req, res) => {
  const { tenantId } = req.params;
  const db = getDb();
  const row = await db.get(
    `SELECT SUM(amount) as pendingRevenue FROM invoices WHERE tenant_id = $1 AND status = 'pending'`,
    [tenantId]
  );
  res.json(row);
});

// Monthly revenue for a tenant (last 6 months)
router.get('/monthly-revenue/:tenantId', authenticateToken, async (req, res) => {
  const { tenantId } = req.params;
  const db = getDb();
  const rows = await db.all(
    `SELECT TO_CHAR(created_at, 'YYYY-MM') as month, SUM(CAST(amount AS NUMERIC)) as totalRevenue
     FROM invoices
     WHERE tenant_id = $1
     GROUP BY TO_CHAR(created_at, 'YYYY-MM')
     ORDER BY month DESC
     LIMIT 6`,
    [tenantId]
  );
  res.json(rows.reverse());
});

export default router;
