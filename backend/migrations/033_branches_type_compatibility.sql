-- Legacy Supabase installations may have branches without the display/type
-- column used by dashboard and branch APIs.
ALTER TABLE branches ADD COLUMN IF NOT EXISTS type TEXT;

-- Preserve existing values and use the organization business type when it is
-- available. The final fallback keeps older rows usable without guessing a
-- specialized industry.
UPDATE branches AS branch
SET type = COALESCE(NULLIF(branch.type, ''), NULLIF(tenant.business_type, ''), 'general')
FROM tenants AS tenant
WHERE tenant.id = branch.tenant_id
  AND (branch.type IS NULL OR branch.type = '');
