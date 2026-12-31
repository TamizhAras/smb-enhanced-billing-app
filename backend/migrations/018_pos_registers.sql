CREATE TABLE IF NOT EXISTS pos_registers (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  branch_id TEXT NOT NULL,
  operator_id TEXT NOT NULL REFERENCES users(id),
  name TEXT NOT NULL,
  credential_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at TIMESTAMPTZ,
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches(tenant_id, id)
);

CREATE TABLE IF NOT EXISTS pos_branch_settings (
  tenant_id TEXT NOT NULL,
  branch_id TEXT NOT NULL,
  discount_limit INTEGER NOT NULL DEFAULT 0 CHECK (discount_limit BETWEEN 0 AND 100),
  partial_payments BOOLEAN NOT NULL DEFAULT false,
  upi_id TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (tenant_id, branch_id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches(tenant_id, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS pos_branch_stock (
  tenant_id TEXT NOT NULL,
  branch_id TEXT NOT NULL,
  item_id TEXT NOT NULL,
  quantity NUMERIC(15,3) NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, branch_id, item_id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches(tenant_id, id),
  FOREIGN KEY (tenant_id, item_id) REFERENCES catalog_items(tenant_id, id)
);

CREATE TABLE IF NOT EXISTS pos_sales (
  id TEXT PRIMARY KEY,
  register_id TEXT NOT NULL REFERENCES pos_registers(id),
  invoice_id TEXT NOT NULL UNIQUE REFERENCES invoices(id) DEFERRABLE INITIALLY DEFERRED,
  payload JSONB NOT NULL,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS pos_stock_movements (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  branch_id TEXT NOT NULL,
  item_id TEXT NOT NULL,
  change NUMERIC(15,3) NOT NULL,
  balance NUMERIC(15,3) NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('delivery', 'count', 'sale')),
  reason TEXT,
  actor_id TEXT NOT NULL REFERENCES users(id),
  sale_id TEXT REFERENCES pos_sales(id),
  needs_review BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, branch_id, item_id) REFERENCES pos_branch_stock(tenant_id, branch_id, item_id)
);

CREATE TABLE IF NOT EXISTS pos_shifts (
  id TEXT PRIMARY KEY,
  register_id TEXT NOT NULL REFERENCES pos_registers(id),
  payload JSONB NOT NULL,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
