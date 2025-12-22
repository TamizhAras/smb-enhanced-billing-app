-- Fix branches table columns to match repository
DO $$
BEGIN
    -- Rename location to address if location exists and address does not
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='branches' AND column_name='location') THEN
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='branches' AND column_name='address') THEN
            ALTER TABLE branches RENAME COLUMN location TO address;
        END IF;
    END IF;

    -- If address still doesn't exist (e.g. location didn't exist), add it
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='branches' AND column_name='address') THEN
        ALTER TABLE branches ADD COLUMN address TEXT;
    END IF;

    -- Rename contact_email to email
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='branches' AND column_name='contact_email') THEN
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='branches' AND column_name='email') THEN
            ALTER TABLE branches RENAME COLUMN contact_email TO email;
        END IF;
    END IF;
    
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='branches' AND column_name='email') THEN
        ALTER TABLE branches ADD COLUMN email TEXT;
    END IF;

    -- Rename contact_phone to phone
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='branches' AND column_name='contact_phone') THEN
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='branches' AND column_name='phone') THEN
            ALTER TABLE branches RENAME COLUMN contact_phone TO phone;
        END IF;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='branches' AND column_name='phone') THEN
        ALTER TABLE branches ADD COLUMN phone TEXT;
    END IF;

    -- Add missing email column to tenants
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='tenants' AND column_name='email') THEN
        ALTER TABLE tenants ADD COLUMN email TEXT;
    END IF;
END $$;
