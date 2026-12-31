ALTER TABLE pos_stock_movements DROP CONSTRAINT IF EXISTS pos_stock_movements_kind_check;
ALTER TABLE pos_stock_movements ADD CONSTRAINT pos_stock_movements_kind_check
  CHECK (kind IN ('delivery', 'count', 'sale', 'return', 'transfer_out', 'transfer_in'));

CREATE TABLE IF NOT EXISTS pos_returns (
  id UUID PRIMARY KEY,
  register_id UUID NOT NULL REFERENCES pos_registers(id),
  sale_id UUID REFERENCES pos_sales(id),
  credit_invoice_id UUID REFERENCES invoices(id),
  state TEXT NOT NULL CHECK (state IN ('cash_refunded', 'review')),
  payload JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
