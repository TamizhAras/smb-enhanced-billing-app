-- Cashiers can report a stock discrepancy without changing inventory. A branch
-- owner or manager reviews the report and performs the appropriate count or
-- delivery adjustment separately, preserving an auditable workflow.
CREATE TABLE IF NOT EXISTS pos_stock_reports (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  branch_id TEXT NOT NULL,
  register_id TEXT NOT NULL,
  item_id TEXT NOT NULL,
  item_name TEXT NOT NULL,
  item_kind TEXT NOT NULL CHECK (item_kind IN ('counted', 'variant', 'measured', 'inventory')),
  observed_quantity_milli BIGINT,
  reason TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'resolved', 'rejected')),
  reported_by TEXT NOT NULL,
  reviewed_by TEXT,
  review_note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  reviewed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS pos_stock_reports_branch_state_idx
  ON pos_stock_reports (tenant_id, branch_id, state, created_at DESC);
