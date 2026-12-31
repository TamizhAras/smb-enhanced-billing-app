ALTER TABLE pos_registers ADD COLUMN IF NOT EXISTS supervisor_id UUID REFERENCES users(id);
ALTER TABLE pos_stock_movements ADD COLUMN IF NOT EXISTS approved_by UUID REFERENCES users(id);
