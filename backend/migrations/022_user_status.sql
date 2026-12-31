-- Add explicit staff lifecycle state for active/inactive administration.
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active';

UPDATE users
   SET status = 'active'
 WHERE status IS NULL OR status = '';

ALTER TABLE users
  DROP CONSTRAINT IF EXISTS users_status_check;

ALTER TABLE users
  ADD CONSTRAINT users_status_check CHECK (status IN ('active', 'inactive'));
