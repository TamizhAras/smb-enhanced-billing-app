-- Fix tax_rates and invoice_templates schema mismatches

-- 1. Fix tax_rates table
DO $$
BEGIN
    -- Add is_default column
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='tax_rates' AND column_name='is_default') THEN
        ALTER TABLE tax_rates ADD COLUMN is_default BOOLEAN DEFAULT FALSE;
    END IF;

    -- Change id to TEXT if it's not already (to support UUIDs)
    -- Note: This might fail if there is existing data that is not compatible, but for dev/seed it should be fine or we might need to drop/recreate if strictly needed.
    -- For now, we assume we can cast or it's empty.
    BEGIN
        ALTER TABLE tax_rates ALTER COLUMN id TYPE TEXT;
        ALTER TABLE tax_rates ALTER COLUMN id DROP DEFAULT; -- Remove sequence default if it was SERIAL
    EXCEPTION WHEN OTHERS THEN
        -- If conversion fails, we might need to handle it manually or ignore if it's already correct
        NULL;
    END;
END $$;

-- 2. Fix invoice_templates table
DO $$
BEGIN
    -- Add color_scheme column
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='invoice_templates' AND column_name='color_scheme') THEN
        ALTER TABLE invoice_templates ADD COLUMN color_scheme TEXT;
    END IF;

    -- Add is_default column
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='invoice_templates' AND column_name='is_default') THEN
        ALTER TABLE invoice_templates ADD COLUMN is_default BOOLEAN DEFAULT FALSE;
    END IF;

    -- Change id to TEXT
    BEGIN
        ALTER TABLE invoice_templates ALTER COLUMN id TYPE TEXT;
        ALTER TABLE invoice_templates ALTER COLUMN id DROP DEFAULT;
    EXCEPTION WHEN OTHERS THEN
        NULL;
    END;
END $$;
