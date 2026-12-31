ALTER TABLE pos_returns
  DROP CONSTRAINT IF EXISTS pos_returns_state_check;

ALTER TABLE pos_returns
  ADD CONSTRAINT pos_returns_state_check
  CHECK (state IN ('cash_refunded', 'upi_refunded', 'credit_issued', 'review', 'rejected'));

ALTER TABLE pos_returns ADD COLUMN IF NOT EXISTS approved_by TEXT REFERENCES users(id);
ALTER TABLE pos_returns ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ;
ALTER TABLE pos_returns ADD COLUMN IF NOT EXISTS refund_method TEXT;
