-- Fix missing columns in various tables

-- 1. Fix Invoices Table
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='invoices' AND column_name='invoice_number') THEN
        ALTER TABLE invoices ADD COLUMN invoice_number TEXT;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='invoices' AND column_name='customer_id') THEN
        ALTER TABLE invoices ADD COLUMN customer_id TEXT;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='invoices' AND column_name='customer_email') THEN
        ALTER TABLE invoices ADD COLUMN customer_email TEXT;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='invoices' AND column_name='customer_address') THEN
        ALTER TABLE invoices ADD COLUMN customer_address TEXT;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='invoices' AND column_name='customer_phone') THEN
        ALTER TABLE invoices ADD COLUMN customer_phone TEXT;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='invoices' AND column_name='issue_date') THEN
        ALTER TABLE invoices ADD COLUMN issue_date TIMESTAMP DEFAULT CURRENT_TIMESTAMP;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='invoices' AND column_name='currency') THEN
        ALTER TABLE invoices ADD COLUMN currency TEXT DEFAULT 'INR';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='invoices' AND column_name='exchange_rate') THEN
        ALTER TABLE invoices ADD COLUMN exchange_rate REAL DEFAULT 1;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='invoices' AND column_name='is_recurring') THEN
        ALTER TABLE invoices ADD COLUMN is_recurring BOOLEAN DEFAULT FALSE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='invoices' AND column_name='recurring_frequency') THEN
        ALTER TABLE invoices ADD COLUMN recurring_frequency TEXT;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='invoices' AND column_name='recurring_end_date') THEN
        ALTER TABLE invoices ADD COLUMN recurring_end_date TIMESTAMP;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='invoices' AND column_name='parent_invoice_id') THEN
        ALTER TABLE invoices ADD COLUMN parent_invoice_id TEXT;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='invoices' AND column_name='footer_text') THEN
        ALTER TABLE invoices ADD COLUMN footer_text TEXT;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='invoices' AND column_name='template_id') THEN
        ALTER TABLE invoices ADD COLUMN template_id TEXT;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='invoices' AND column_name='sent_at') THEN
        ALTER TABLE invoices ADD COLUMN sent_at TIMESTAMP;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='invoices' AND column_name='reminders_sent') THEN
        ALTER TABLE invoices ADD COLUMN reminders_sent INTEGER DEFAULT 0;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='invoices' AND column_name='last_reminder_date') THEN
        ALTER TABLE invoices ADD COLUMN last_reminder_date TIMESTAMP;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='invoices' AND column_name='updated_at') THEN
        ALTER TABLE invoices ADD COLUMN updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP;
    END IF;
END $$;

-- 2. Fix Customers Table
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='customers' AND column_name='city') THEN
        ALTER TABLE customers ADD COLUMN city TEXT;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='customers' AND column_name='state') THEN
        ALTER TABLE customers ADD COLUMN state TEXT;
    END IF;
END $$;

-- 3. Fix Tax Rates Table
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='tax_rates' AND column_name='is_default') THEN
        ALTER TABLE tax_rates ADD COLUMN is_default BOOLEAN DEFAULT FALSE;
    END IF;
END $$;

-- 4. Fix Invoice Templates Table
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='invoice_templates' AND column_name='color_scheme') THEN
        ALTER TABLE invoice_templates ADD COLUMN color_scheme TEXT;
    END IF;
END $$;
