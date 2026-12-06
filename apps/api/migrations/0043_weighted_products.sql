-- Phase N6: fixed-point weighted quantities and retail scale PLUs.
ALTER TABLE variants ADD COLUMN measurement_mode TEXT NOT NULL DEFAULT 'unit' CHECK(measurement_mode IN ('unit','weighted'));
ALTER TABLE variants ADD COLUMN quantity_scale INTEGER NOT NULL DEFAULT 1 CHECK(quantity_scale IN (1,1000));
ALTER TABLE variants ADD COLUMN price_basis_quantity INTEGER NOT NULL DEFAULT 1 CHECK(price_basis_quantity IN (1,1000));
ALTER TABLE variants ADD COLUMN quantity_step INTEGER NOT NULL DEFAULT 1 CHECK(quantity_step>0);
ALTER TABLE variants ADD COLUMN scale_plu TEXT;
CREATE UNIQUE INDEX variants_org_scale_plu_unique ON variants(organization_id,scale_plu) WHERE scale_plu IS NOT NULL;

ALTER TABLE order_items ADD COLUMN quantity_scale_snapshot INTEGER NOT NULL DEFAULT 1 CHECK(quantity_scale_snapshot>0);
ALTER TABLE order_items ADD COLUMN price_basis_quantity_snapshot INTEGER NOT NULL DEFAULT 1 CHECK(price_basis_quantity_snapshot>0);
ALTER TABLE order_items ADD COLUMN unit_snapshot TEXT NOT NULL DEFAULT 'pcs';
