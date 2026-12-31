ALTER TABLE pos_stock_movements DROP CONSTRAINT IF EXISTS pos_stock_movements_kind_check;
ALTER TABLE pos_stock_movements ADD CONSTRAINT pos_stock_movements_kind_check
  CHECK (kind IN ('delivery', 'count', 'sale', 'return', 'transfer_out', 'transfer_in'));

CREATE TABLE IF NOT EXISTS pos_transfers (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL,
  source_branch_id UUID NOT NULL,
  target_branch_id UUID NOT NULL,
  item_id UUID NOT NULL,
  quantity_milli BIGINT NOT NULL CHECK (quantity_milli > 0),
  received_quantity_milli BIGINT NOT NULL DEFAULT 0 CHECK (received_quantity_milli >= 0 AND received_quantity_milli <= quantity_milli),
  state TEXT NOT NULL CHECK (state IN ('dispatched', 'disputed', 'received', 'resolved', 'cancelled')),
  reason TEXT NOT NULL,
  resolution TEXT,
  dispatched_by UUID NOT NULL REFERENCES users(id),
  received_by UUID REFERENCES users(id),
  resolved_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  received_at TIMESTAMPTZ,
  resolved_at TIMESTAMPTZ,
  FOREIGN KEY (tenant_id, source_branch_id) REFERENCES branches(tenant_id, id),
  FOREIGN KEY (tenant_id, target_branch_id) REFERENCES branches(tenant_id, id),
  FOREIGN KEY (tenant_id, item_id) REFERENCES catalog_items(tenant_id, id),
  CHECK (source_branch_id <> target_branch_id)
);

CREATE INDEX IF NOT EXISTS pos_transfers_source_idx ON pos_transfers (tenant_id, source_branch_id, created_at DESC);
CREATE INDEX IF NOT EXISTS pos_transfers_target_idx ON pos_transfers (tenant_id, target_branch_id, created_at DESC);
