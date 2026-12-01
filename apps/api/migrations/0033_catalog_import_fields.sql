-- Extended catalog & variant attributes and case-insensitive category lookup index for Excel/WooCommerce imports.

ALTER TABLE products ADD COLUMN description TEXT;
ALTER TABLE products ADD COLUMN brand TEXT;

ALTER TABLE variants ADD COLUMN unit TEXT NOT NULL DEFAULT 'pcs';
ALTER TABLE variants ADD COLUMN tax_code TEXT;

CREATE INDEX IF NOT EXISTS categories_org_lower_name_idx
  ON categories(organization_id, lower(name));
