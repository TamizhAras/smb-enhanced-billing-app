-- Keep invoice numbers unique within a tenant branch while allowing legacy NULLs.
-- Some older installs skipped the invoice-column migration; make this upgrade
-- self-healing so a fresh or partially upgraded schema can still converge.
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS invoice_number TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS invoices_tenant_branch_number_uq
  ON invoices (tenant_id, branch_id, invoice_number)
  WHERE invoice_number IS NOT NULL;
