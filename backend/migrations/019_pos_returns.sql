ALTER TABLE pos_stock_movements DROP CONSTRAINT IF EXISTS pos_stock_movements_kind_check;
ALTER TABLE pos_stock_movements ADD CONSTRAINT pos_stock_movements_kind_check
  CHECK (kind IN ('delivery', 'count', 'sale', 'return', 'transfer_out', 'transfer_in'));

CREATE TABLE IF NOT EXISTS pos_returns (
  id TEXT PRIMARY KEY,
  register_id TEXT NOT NULL REFERENCES pos_registers(id),
  sale_id TEXT REFERENCES pos_sales(id),
  credit_invoice_id TEXT REFERENCES invoices(id),
  state TEXT NOT NULL CHECK (state IN ('cash_refunded', 'review')),
  payload JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
