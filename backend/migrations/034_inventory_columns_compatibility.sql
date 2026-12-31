-- Legacy Supabase inventory tables may predate the stock-threshold fields
-- used by the WebApp inventory repository.
ALTER TABLE inventory
  ADD COLUMN IF NOT EXISTS min_stock_level INTEGER DEFAULT 10;

UPDATE inventory
SET min_stock_level = 10
WHERE min_stock_level IS NULL;
