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

CREATE TRIGGER weighted_measurement_guard BEFORE UPDATE OF measurement_mode,quantity_scale,price_basis_quantity,unit,tracking_mode,batch_tracking ON variants WHEN (NEW.measurement_mode='weighted' AND (NEW.tracking_mode<>'none' OR NEW.batch_tracking<>0)) OR ((OLD.measurement_mode<>NEW.measurement_mode OR OLD.quantity_scale<>NEW.quantity_scale OR OLD.price_basis_quantity<>NEW.price_basis_quantity OR ((OLD.measurement_mode='weighted' OR NEW.measurement_mode='weighted') AND OLD.unit<>NEW.unit)) AND EXISTS(SELECT 1 FROM stock_balances b WHERE b.variant_id=OLD.id AND b.organization_id=OLD.organization_id AND b.quantity<>0)) BEGIN SELECT RAISE(ABORT,'MEASUREMENT_STOCK_EXISTS'); END;
