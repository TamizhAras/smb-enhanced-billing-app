ALTER TABLE pos_stock_movements
  ALTER COLUMN item_id DROP NOT NULL,
  ALTER COLUMN balance DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS inventory_id TEXT,
  ADD COLUMN IF NOT EXISTS inventory_name TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'pos_stock_movements'::regclass
      AND conname = 'pos_stock_movements_item_source_check'
  ) THEN
    ALTER TABLE pos_stock_movements ADD CONSTRAINT pos_stock_movements_item_source_check
      CHECK (
        (item_id IS NOT NULL AND inventory_id IS NULL AND balance IS NOT NULL) OR
        (item_id IS NULL AND inventory_id IS NOT NULL AND inventory_name IS NOT NULL
          AND (balance IS NOT NULL OR needs_review))
      );
  END IF;
END $$;
