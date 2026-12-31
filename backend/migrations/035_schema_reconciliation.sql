-- Idempotent compatibility pass for databases created by older WebApp
-- versions. CREATE TABLE IF NOT EXISTS does not add columns to an existing
-- table, so every block below conditionally adds fields required by the
-- current repositories/controllers without dropping or rewriting data.

DO $$
BEGIN
  IF to_regclass('public.tenants') IS NOT NULL THEN
    ALTER TABLE public.tenants
      ADD COLUMN IF NOT EXISTS email TEXT,
      ADD COLUMN IF NOT EXISTS business_type TEXT NOT NULL DEFAULT 'general';
  END IF;

  IF to_regclass('public.branches') IS NOT NULL THEN
    ALTER TABLE public.branches
      ADD COLUMN IF NOT EXISTS type TEXT,
      ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'active',
      ADD COLUMN IF NOT EXISTS location TEXT,
      ADD COLUMN IF NOT EXISTS address TEXT,
      ADD COLUMN IF NOT EXISTS contact_phone TEXT,
      ADD COLUMN IF NOT EXISTS contact_email TEXT,
      ADD COLUMN IF NOT EXISTS email TEXT,
      ADD COLUMN IF NOT EXISTS phone TEXT;
  END IF;

  IF to_regclass('public.users') IS NOT NULL THEN
    ALTER TABLE public.users
      ADD COLUMN IF NOT EXISTS username TEXT,
      ADD COLUMN IF NOT EXISTS name TEXT,
      ADD COLUMN IF NOT EXISTS email TEXT,
      ADD COLUMN IF NOT EXISTS phone TEXT,
      ADD COLUMN IF NOT EXISTS is_active BOOLEAN DEFAULT true,
      ADD COLUMN IF NOT EXISTS last_login TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active';
  END IF;

  IF to_regclass('public.invoices') IS NOT NULL THEN
    ALTER TABLE public.invoices
      ADD COLUMN IF NOT EXISTS invoice_number TEXT,
      ADD COLUMN IF NOT EXISTS customer_id UUID,
      ADD COLUMN IF NOT EXISTS customer_email TEXT,
      ADD COLUMN IF NOT EXISTS customer_address TEXT,
      ADD COLUMN IF NOT EXISTS customer_phone TEXT,
      ADD COLUMN IF NOT EXISTS issue_date TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
      ADD COLUMN IF NOT EXISTS due_date TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS subtotal REAL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS discount_type TEXT,
      ADD COLUMN IF NOT EXISTS discount_value REAL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS discount_amount REAL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS tax_rate REAL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS tax_amount REAL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS total_amount REAL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS paid_amount REAL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS outstanding_amount REAL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS payment_terms TEXT,
      ADD COLUMN IF NOT EXISTS currency TEXT DEFAULT 'INR',
      ADD COLUMN IF NOT EXISTS exchange_rate REAL DEFAULT 1,
      ADD COLUMN IF NOT EXISTS is_recurring BOOLEAN DEFAULT false,
      ADD COLUMN IF NOT EXISTS recurring_frequency TEXT,
      ADD COLUMN IF NOT EXISTS recurring_end_date TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS parent_invoice_id UUID,
      ADD COLUMN IF NOT EXISTS notes TEXT,
      ADD COLUMN IF NOT EXISTS terms TEXT,
      ADD COLUMN IF NOT EXISTS footer_text TEXT,
      ADD COLUMN IF NOT EXISTS template_id UUID,
      ADD COLUMN IF NOT EXISTS sent_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS reminders_sent INTEGER DEFAULT 0,
      ADD COLUMN IF NOT EXISTS last_reminder_date TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS po_number TEXT,
      ADD COLUMN IF NOT EXISTS project_id TEXT,
      ADD COLUMN IF NOT EXISTS tags TEXT,
      ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP;
  END IF;

  IF to_regclass('public.customers') IS NOT NULL THEN
    ALTER TABLE public.customers
      ADD COLUMN IF NOT EXISTS postal_code TEXT,
      ADD COLUMN IF NOT EXISTS country TEXT,
      ADD COLUMN IF NOT EXISTS gst_number TEXT,
      ADD COLUMN IF NOT EXISTS pan_number TEXT,
      ADD COLUMN IF NOT EXISTS credit_limit REAL,
      ADD COLUMN IF NOT EXISTS payment_terms INTEGER,
      ADD COLUMN IF NOT EXISTS notes TEXT,
      ADD COLUMN IF NOT EXISTS type TEXT DEFAULT 'individual',
      ADD COLUMN IF NOT EXISTS category TEXT,
      ADD COLUMN IF NOT EXISTS tags TEXT,
      ADD COLUMN IF NOT EXISTS total_spent REAL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS total_orders INTEGER DEFAULT 0,
      ADD COLUMN IF NOT EXISTS average_order_value REAL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS last_order_date TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'active',
      ADD COLUMN IF NOT EXISTS preferred_payment_method TEXT,
      ADD COLUMN IF NOT EXISTS acquisition_source TEXT,
      ADD COLUMN IF NOT EXISTS referred_by TEXT,
      ADD COLUMN IF NOT EXISTS city TEXT,
      ADD COLUMN IF NOT EXISTS state TEXT,
      ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP;
  END IF;

  IF to_regclass('public.inventory') IS NOT NULL THEN
    ALTER TABLE public.inventory
      ADD COLUMN IF NOT EXISTS sku TEXT,
      ADD COLUMN IF NOT EXISTS category TEXT,
      ADD COLUMN IF NOT EXISTS quantity NUMERIC DEFAULT 0,
      ADD COLUMN IF NOT EXISTS min_stock_level INTEGER DEFAULT 10,
      ADD COLUMN IF NOT EXISTS cost_price REAL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS selling_price REAL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
      ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP;
  END IF;

  IF to_regclass('public.payments') IS NOT NULL THEN
    ALTER TABLE public.payments
      ADD COLUMN IF NOT EXISTS invoice_number TEXT,
      ADD COLUMN IF NOT EXISTS customer_id UUID,
      ADD COLUMN IF NOT EXISTS customer_name TEXT,
      ADD COLUMN IF NOT EXISTS amount REAL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS method TEXT,
      ADD COLUMN IF NOT EXISTS reference TEXT,
      ADD COLUMN IF NOT EXISTS notes TEXT,
      ADD COLUMN IF NOT EXISTS payment_date TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
      ADD COLUMN IF NOT EXISTS tenant_id UUID,
      ADD COLUMN IF NOT EXISTS branch_id UUID,
      ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP;
  END IF;

  IF to_regclass('public.tax_rates') IS NOT NULL THEN
    ALTER TABLE public.tax_rates
      ADD COLUMN IF NOT EXISTS tenant_id UUID,
      ADD COLUMN IF NOT EXISTS branch_id UUID,
      ADD COLUMN IF NOT EXISTS is_default BOOLEAN DEFAULT false,
      ADD COLUMN IF NOT EXISTS is_active BOOLEAN DEFAULT true;
  END IF;

  IF to_regclass('public.invoice_templates') IS NOT NULL THEN
    ALTER TABLE public.invoice_templates
      ADD COLUMN IF NOT EXISTS tenant_id UUID,
      ADD COLUMN IF NOT EXISTS layout TEXT,
      ADD COLUMN IF NOT EXISTS color_scheme TEXT,
      ADD COLUMN IF NOT EXISTS is_default BOOLEAN DEFAULT false;
  END IF;

  IF to_regclass('public.company_settings') IS NOT NULL THEN
    ALTER TABLE public.company_settings
      ADD COLUMN IF NOT EXISTS company_name TEXT,
      ADD COLUMN IF NOT EXISTS company_address TEXT,
      ADD COLUMN IF NOT EXISTS company_phone TEXT,
      ADD COLUMN IF NOT EXISTS company_email TEXT,
      ADD COLUMN IF NOT EXISTS company_website TEXT,
      ADD COLUMN IF NOT EXISTS tax_id TEXT,
      ADD COLUMN IF NOT EXISTS logo_url TEXT,
      ADD COLUMN IF NOT EXISTS default_currency TEXT DEFAULT 'INR',
      ADD COLUMN IF NOT EXISTS default_tax_rate REAL DEFAULT 18,
      ADD COLUMN IF NOT EXISTS invoice_prefix TEXT DEFAULT 'INV',
      ADD COLUMN IF NOT EXISTS invoice_start_number INTEGER DEFAULT 1,
      ADD COLUMN IF NOT EXISTS communication_settings TEXT,
      ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP;
  END IF;

  IF to_regclass('public.catalog_products') IS NOT NULL THEN
    ALTER TABLE public.catalog_products
      ADD COLUMN IF NOT EXISTS tenant_id UUID,
      ADD COLUMN IF NOT EXISTS name TEXT,
      ADD COLUMN IF NOT EXISTS kind TEXT DEFAULT 'counted';
  END IF;

  IF to_regclass('public.catalog_items') IS NOT NULL THEN
    ALTER TABLE public.catalog_items
      ADD COLUMN IF NOT EXISTS tenant_id UUID,
      ADD COLUMN IF NOT EXISTS product_id UUID,
      ADD COLUMN IF NOT EXISTS label TEXT,
      ADD COLUMN IF NOT EXISTS unit TEXT DEFAULT 'piece',
      ADD COLUMN IF NOT EXISTS barcode TEXT,
      ADD COLUMN IF NOT EXISTS default_price_minor INTEGER DEFAULT 0;
  END IF;

  IF to_regclass('public.catalog_branch_prices') IS NOT NULL THEN
    ALTER TABLE public.catalog_branch_prices
      ADD COLUMN IF NOT EXISTS tenant_id UUID,
      ADD COLUMN IF NOT EXISTS branch_id UUID,
      ADD COLUMN IF NOT EXISTS item_id UUID,
      ADD COLUMN IF NOT EXISTS price_minor INTEGER DEFAULT 0;
  END IF;

  IF to_regclass('public.pos_registers') IS NOT NULL THEN
    ALTER TABLE public.pos_registers
      ADD COLUMN IF NOT EXISTS tenant_id UUID,
      ADD COLUMN IF NOT EXISTS branch_id UUID,
      ADD COLUMN IF NOT EXISTS operator_id UUID,
      ADD COLUMN IF NOT EXISTS name TEXT,
      ADD COLUMN IF NOT EXISTS credential_hash TEXT,
      ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
      ADD COLUMN IF NOT EXISTS revoked_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS supervisor_id UUID;
  END IF;

  IF to_regclass('public.pos_branch_settings') IS NOT NULL THEN
    ALTER TABLE public.pos_branch_settings
      ADD COLUMN IF NOT EXISTS tenant_id UUID,
      ADD COLUMN IF NOT EXISTS branch_id UUID,
      ADD COLUMN IF NOT EXISTS discount_limit INTEGER DEFAULT 0,
      ADD COLUMN IF NOT EXISTS partial_payments BOOLEAN DEFAULT false,
      ADD COLUMN IF NOT EXISTS upi_id TEXT DEFAULT '',
      ADD COLUMN IF NOT EXISTS cross_branch_returns BOOLEAN DEFAULT false;
  END IF;

  IF to_regclass('public.pos_branch_stock') IS NOT NULL THEN
    ALTER TABLE public.pos_branch_stock
      ADD COLUMN IF NOT EXISTS tenant_id UUID,
      ADD COLUMN IF NOT EXISTS branch_id UUID,
      ADD COLUMN IF NOT EXISTS item_id UUID,
      ADD COLUMN IF NOT EXISTS quantity NUMERIC(15,3) DEFAULT 0;
  END IF;

  IF to_regclass('public.pos_sales') IS NOT NULL THEN
    ALTER TABLE public.pos_sales
      ADD COLUMN IF NOT EXISTS register_id UUID,
      ADD COLUMN IF NOT EXISTS invoice_id UUID,
      ADD COLUMN IF NOT EXISTS payload JSONB DEFAULT '{}'::jsonb,
      ADD COLUMN IF NOT EXISTS synced_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP;
  END IF;

  IF to_regclass('public.pos_stock_movements') IS NOT NULL THEN
    ALTER TABLE public.pos_stock_movements
      ADD COLUMN IF NOT EXISTS tenant_id UUID,
      ADD COLUMN IF NOT EXISTS branch_id UUID,
      ADD COLUMN IF NOT EXISTS item_id UUID,
      ADD COLUMN IF NOT EXISTS inventory_id UUID,
      ADD COLUMN IF NOT EXISTS inventory_name TEXT,
      ADD COLUMN IF NOT EXISTS change NUMERIC(15,3),
      ADD COLUMN IF NOT EXISTS balance NUMERIC(15,3),
      ADD COLUMN IF NOT EXISTS kind TEXT,
      ADD COLUMN IF NOT EXISTS reason TEXT,
      ADD COLUMN IF NOT EXISTS actor_id UUID,
      ADD COLUMN IF NOT EXISTS sale_id UUID,
      ADD COLUMN IF NOT EXISTS needs_review BOOLEAN DEFAULT false,
      ADD COLUMN IF NOT EXISTS approved_by UUID,
      ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP;
  END IF;

  IF to_regclass('public.pos_shifts') IS NOT NULL THEN
    ALTER TABLE public.pos_shifts
      ADD COLUMN IF NOT EXISTS register_id UUID,
      ADD COLUMN IF NOT EXISTS payload JSONB DEFAULT '{}'::jsonb,
      ADD COLUMN IF NOT EXISTS synced_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP;
  END IF;

  IF to_regclass('public.pos_returns') IS NOT NULL THEN
    ALTER TABLE public.pos_returns
      ADD COLUMN IF NOT EXISTS register_id UUID,
      ADD COLUMN IF NOT EXISTS sale_id UUID,
      ADD COLUMN IF NOT EXISTS credit_invoice_id UUID,
      ADD COLUMN IF NOT EXISTS state TEXT,
      ADD COLUMN IF NOT EXISTS payload JSONB DEFAULT '{}'::jsonb,
      ADD COLUMN IF NOT EXISTS approved_by UUID,
      ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS refund_method TEXT,
      ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP;
  END IF;

  IF to_regclass('public.pos_transfers') IS NOT NULL THEN
    ALTER TABLE public.pos_transfers
      ADD COLUMN IF NOT EXISTS tenant_id UUID,
      ADD COLUMN IF NOT EXISTS source_branch_id UUID,
      ADD COLUMN IF NOT EXISTS target_branch_id UUID,
      ADD COLUMN IF NOT EXISTS item_id UUID,
      ADD COLUMN IF NOT EXISTS dispatched_by UUID,
      ADD COLUMN IF NOT EXISTS received_by UUID,
      ADD COLUMN IF NOT EXISTS resolved_by UUID,
      ADD COLUMN IF NOT EXISTS receive_payload JSONB;
  END IF;

  IF to_regclass('public.pos_stock_reports') IS NOT NULL THEN
    ALTER TABLE public.pos_stock_reports
      ADD COLUMN IF NOT EXISTS tenant_id UUID,
      ADD COLUMN IF NOT EXISTS branch_id UUID,
      ADD COLUMN IF NOT EXISTS register_id UUID,
      ADD COLUMN IF NOT EXISTS item_id UUID,
      ADD COLUMN IF NOT EXISTS item_name TEXT,
      ADD COLUMN IF NOT EXISTS item_kind TEXT,
      ADD COLUMN IF NOT EXISTS observed_quantity_milli BIGINT,
      ADD COLUMN IF NOT EXISTS reason TEXT,
      ADD COLUMN IF NOT EXISTS state TEXT DEFAULT 'open',
      ADD COLUMN IF NOT EXISTS reported_by UUID,
      ADD COLUMN IF NOT EXISTS reviewed_by UUID,
      ADD COLUMN IF NOT EXISTS review_note TEXT,
      ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
      ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ;
  END IF;

  IF to_regclass('public.customer_visits') IS NOT NULL THEN
    ALTER TABLE public.customer_visits
      ADD COLUMN IF NOT EXISTS tenant_id UUID,
      ADD COLUMN IF NOT EXISTS branch_id UUID,
      ADD COLUMN IF NOT EXISTS customer_id UUID,
      ADD COLUMN IF NOT EXISTS purpose TEXT,
      ADD COLUMN IF NOT EXISTS duration INTEGER,
      ADD COLUMN IF NOT EXISTS outcome TEXT,
      ADD COLUMN IF NOT EXISTS notes TEXT,
      ADD COLUMN IF NOT EXISTS follow_up_required BOOLEAN DEFAULT false,
      ADD COLUMN IF NOT EXISTS follow_up_date TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS created_by UUID,
      ADD COLUMN IF NOT EXISTS visit_date TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
      ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP;
  END IF;

  IF to_regclass('public.staff_directory') IS NOT NULL THEN
    ALTER TABLE public.staff_directory
      ADD COLUMN IF NOT EXISTS tenant_id UUID,
      ADD COLUMN IF NOT EXISTS branch_id UUID,
      ADD COLUMN IF NOT EXISTS name TEXT,
      ADD COLUMN IF NOT EXISTS email TEXT,
      ADD COLUMN IF NOT EXISTS phone TEXT,
      ADD COLUMN IF NOT EXISTS role TEXT,
      ADD COLUMN IF NOT EXISTS permissions JSONB DEFAULT '{}'::jsonb,
      ADD COLUMN IF NOT EXISTS is_active BOOLEAN DEFAULT true,
      ADD COLUMN IF NOT EXISTS last_login TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
      ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP;
  END IF;

  IF to_regclass('public.workspace_tasks') IS NOT NULL THEN
    ALTER TABLE public.workspace_tasks
      ADD COLUMN IF NOT EXISTS tenant_id UUID,
      ADD COLUMN IF NOT EXISTS branch_id UUID,
      ADD COLUMN IF NOT EXISTS title TEXT,
      ADD COLUMN IF NOT EXISTS description TEXT,
      ADD COLUMN IF NOT EXISTS assigned_to BIGINT,
      ADD COLUMN IF NOT EXISTS assigned_to_name TEXT,
      ADD COLUMN IF NOT EXISTS customer_id UUID,
      ADD COLUMN IF NOT EXISTS customer_name TEXT,
      ADD COLUMN IF NOT EXISTS invoice_id UUID,
      ADD COLUMN IF NOT EXISTS type TEXT,
      ADD COLUMN IF NOT EXISTS priority TEXT,
      ADD COLUMN IF NOT EXISTS status TEXT,
      ADD COLUMN IF NOT EXISTS due_date TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS completed_date TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS estimated_duration NUMERIC,
      ADD COLUMN IF NOT EXISTS actual_duration NUMERIC,
      ADD COLUMN IF NOT EXISTS attachments JSONB DEFAULT '[]'::jsonb,
      ADD COLUMN IF NOT EXISTS comments JSONB DEFAULT '[]'::jsonb,
      ADD COLUMN IF NOT EXISTS created_by UUID,
      ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
      ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP;
  END IF;

  IF to_regclass('public.workspace_feedback') IS NOT NULL THEN
    ALTER TABLE public.workspace_feedback
      ADD COLUMN IF NOT EXISTS tenant_id UUID,
      ADD COLUMN IF NOT EXISTS branch_id UUID,
      ADD COLUMN IF NOT EXISTS customer_id UUID,
      ADD COLUMN IF NOT EXISTS invoice_id UUID,
      ADD COLUMN IF NOT EXISTS customer_name TEXT,
      ADD COLUMN IF NOT EXISTS rating INTEGER,
      ADD COLUMN IF NOT EXISTS comment TEXT,
      ADD COLUMN IF NOT EXISTS sentiment TEXT,
      ADD COLUMN IF NOT EXISTS feedback_date TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS response_method TEXT,
      ADD COLUMN IF NOT EXISTS responded BOOLEAN DEFAULT false,
      ADD COLUMN IF NOT EXISTS response_date TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS response_note TEXT,
      ADD COLUMN IF NOT EXISTS tags JSONB DEFAULT '[]'::jsonb,
      ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP;
  END IF;

  IF to_regclass('public.message_deliveries') IS NOT NULL THEN
    ALTER TABLE public.message_deliveries
      ADD COLUMN IF NOT EXISTS tenant_id UUID,
      ADD COLUMN IF NOT EXISTS branch_id UUID,
      ADD COLUMN IF NOT EXISTS channel TEXT,
      ADD COLUMN IF NOT EXISTS recipient TEXT,
      ADD COLUMN IF NOT EXISTS subject TEXT,
      ADD COLUMN IF NOT EXISTS body TEXT,
      ADD COLUMN IF NOT EXISTS provider TEXT,
      ADD COLUMN IF NOT EXISTS status TEXT,
      ADD COLUMN IF NOT EXISTS provider_message_id TEXT,
      ADD COLUMN IF NOT EXISTS error TEXT,
      ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP;
  END IF;
END $$;

-- Backfill the most important safe defaults after adding legacy columns.
UPDATE inventory SET min_stock_level = 10 WHERE min_stock_level IS NULL;
UPDATE branches SET status = 'active' WHERE status IS NULL OR status = '';
UPDATE users SET status = 'active' WHERE status IS NULL OR status = '';
