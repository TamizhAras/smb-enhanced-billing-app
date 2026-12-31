ALTER TABLE pos_registers ADD COLUMN IF NOT EXISTS supervisor_id TEXT REFERENCES users(id);
ALTER TABLE pos_stock_movements ADD COLUMN IF NOT EXISTS approved_by TEXT REFERENCES users(id);
