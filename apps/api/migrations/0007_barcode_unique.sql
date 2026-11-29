-- Disallow ambiguous scanner matches inside a single merchant.
CREATE UNIQUE INDEX IF NOT EXISTS variants_org_barcode_unique
ON variants(organization_id,barcode) WHERE barcode IS NOT NULL AND barcode!='';
