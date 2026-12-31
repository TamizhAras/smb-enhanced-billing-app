ALTER TABLE pos_branch_settings
  ADD COLUMN IF NOT EXISTS cross_branch_returns BOOLEAN NOT NULL DEFAULT false;
