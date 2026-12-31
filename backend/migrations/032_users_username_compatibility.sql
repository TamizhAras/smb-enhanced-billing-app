-- Legacy Supabase installations may have a users table created before the
-- username field was introduced. Keep the column nullable so existing rows
-- remain untouched; login already supports email and name as identifiers.
ALTER TABLE users ADD COLUMN IF NOT EXISTS username TEXT;

CREATE INDEX IF NOT EXISTS users_username_idx ON users (username);
