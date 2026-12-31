-- Durable WebApp workspace records. These are deliberately separate from the
-- authentication users table so the staff directory can contain operational
-- contacts without creating login accounts.
CREATE TABLE IF NOT EXISTS staff_directory (
  id BIGSERIAL PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  branch_id UUID REFERENCES branches(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  email TEXT,
  phone TEXT,
  role TEXT NOT NULL CHECK (role IN ('owner', 'manager', 'staff', 'viewer')),
  permissions JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_active BOOLEAN NOT NULL DEFAULT true,
  last_login TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS staff_directory_scope_idx ON staff_directory (tenant_id, branch_id, is_active);

CREATE TABLE IF NOT EXISTS workspace_tasks (
  id BIGSERIAL PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  branch_id UUID REFERENCES branches(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  description TEXT,
  assigned_to BIGINT REFERENCES staff_directory(id) ON DELETE SET NULL,
  assigned_to_name TEXT,
  customer_id UUID,
  customer_name TEXT,
  invoice_id UUID,
  type TEXT NOT NULL CHECK (type IN ('followup', 'delivery', 'collection', 'support', 'sales', 'other')),
  priority TEXT NOT NULL CHECK (priority IN ('low', 'medium', 'high', 'urgent')),
  status TEXT NOT NULL CHECK (status IN ('pending', 'in-progress', 'completed', 'cancelled')),
  due_date TIMESTAMPTZ NOT NULL,
  completed_date TIMESTAMPTZ,
  estimated_duration NUMERIC,
  actual_duration NUMERIC,
  attachments JSONB NOT NULL DEFAULT '[]'::jsonb,
  comments JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS workspace_tasks_scope_idx ON workspace_tasks (tenant_id, branch_id, status, due_date);

CREATE TABLE IF NOT EXISTS workspace_feedback (
  id BIGSERIAL PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  branch_id UUID REFERENCES branches(id) ON DELETE SET NULL,
  customer_id UUID NOT NULL,
  invoice_id UUID,
  customer_name TEXT NOT NULL,
  rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment TEXT,
  sentiment TEXT NOT NULL CHECK (sentiment IN ('positive', 'neutral', 'negative')),
  feedback_date TIMESTAMPTZ NOT NULL,
  response_method TEXT NOT NULL CHECK (response_method IN ('in-person', 'phone', 'email', 'whatsapp', 'survey')),
  responded BOOLEAN NOT NULL DEFAULT false,
  response_date TIMESTAMPTZ,
  response_note TEXT,
  tags JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS workspace_feedback_scope_idx ON workspace_feedback (tenant_id, branch_id, feedback_date DESC);
