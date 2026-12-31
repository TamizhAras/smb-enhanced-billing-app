ALTER TABLE tenants ADD COLUMN IF NOT EXISTS business_type TEXT NOT NULL DEFAULT 'general'
  CHECK (business_type IN ('textile', 'grocery', 'services', 'general'));

CREATE TABLE IF NOT EXISTS catalog_products (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES tenants(id),
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('counted', 'variant', 'measured', 'service')),
  UNIQUE (tenant_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS catalog_products_tenant_name_idx
  ON catalog_products (tenant_id, LOWER(name));

CREATE TABLE IF NOT EXISTS catalog_items (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL,
  product_id UUID NOT NULL,
  label TEXT NOT NULL,
  unit TEXT NOT NULL,
  barcode TEXT,
  default_price_minor INTEGER NOT NULL CHECK (default_price_minor >= 0),
  FOREIGN KEY (tenant_id, product_id) REFERENCES catalog_products(tenant_id, id),
  UNIQUE (tenant_id, barcode),
  UNIQUE (tenant_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS branches_tenant_id_id_idx ON branches (tenant_id, id);

CREATE TABLE IF NOT EXISTS catalog_branch_prices (
  tenant_id UUID NOT NULL,
  branch_id UUID NOT NULL,
  item_id UUID NOT NULL,
  price_minor INTEGER NOT NULL CHECK (price_minor >= 0),
  PRIMARY KEY (tenant_id, branch_id, item_id),
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, item_id) REFERENCES catalog_items(tenant_id, id) ON DELETE CASCADE
);
