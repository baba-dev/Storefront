-- Phase N7: retail bundles/multipacks consume component stock; bundles hold no phantom stock.
ALTER TABLE variants ADD COLUMN is_bundle INTEGER NOT NULL DEFAULT 0 CHECK(is_bundle IN (0,1));

CREATE TABLE bundle_components (
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  bundle_variant_id TEXT NOT NULL REFERENCES variants(id),
  component_variant_id TEXT NOT NULL REFERENCES variants(id),
  quantity INTEGER NOT NULL CHECK(quantity>0),
  created_at INTEGER NOT NULL,
  PRIMARY KEY(organization_id,bundle_variant_id,component_variant_id),
  CHECK(bundle_variant_id<>component_variant_id)
);
CREATE INDEX bundle_component_reverse_idx ON bundle_components(organization_id,component_variant_id);
CREATE TRIGGER bundle_component_scope_guard BEFORE INSERT ON bundle_components BEGIN
  SELECT RAISE(ABORT,'INVALID_BUNDLE_COMPONENT') WHERE NOT EXISTS (
    SELECT 1 FROM variants b JOIN variants c ON c.organization_id=b.organization_id
    WHERE b.id=NEW.bundle_variant_id AND c.id=NEW.component_variant_id
      AND b.organization_id=NEW.organization_id AND b.is_bundle=1
      AND c.track_stock=1 AND c.is_bundle=0 AND c.tracking_mode='none'
      AND c.batch_tracking=0 AND c.measurement_mode='unit'
  );
END;

CREATE TABLE order_item_bundle_components (
  order_item_id TEXT NOT NULL REFERENCES order_items(id),
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  component_variant_id TEXT NOT NULL REFERENCES variants(id),
  quantity_per_bundle INTEGER NOT NULL CHECK(quantity_per_bundle>0),
  total_quantity INTEGER NOT NULL CHECK(total_quantity>0),
  unit_cost_minor_snapshot INTEGER NOT NULL DEFAULT 0 CHECK(unit_cost_minor_snapshot>=0),
  cogs_total_minor INTEGER NOT NULL DEFAULT 0 CHECK(cogs_total_minor>=0),
  PRIMARY KEY(order_item_id,component_variant_id)
);

CREATE TRIGGER bundle_variant_integrity BEFORE UPDATE OF is_bundle,track_stock,tracking_mode,batch_tracking,measurement_mode ON variants WHEN (NEW.is_bundle=1 AND (NEW.track_stock<>0 OR NEW.tracking_mode<>'none' OR NEW.batch_tracking<>0 OR NEW.measurement_mode<>'unit' OR EXISTS(SELECT 1 FROM stock_balances b WHERE b.organization_id=NEW.organization_id AND b.variant_id=NEW.id AND b.quantity<>0))) OR (EXISTS(SELECT 1 FROM bundle_components bc WHERE bc.organization_id=NEW.organization_id AND bc.component_variant_id=NEW.id) AND (NEW.is_bundle<>0 OR NEW.track_stock<>1 OR NEW.tracking_mode<>'none' OR NEW.batch_tracking<>0 OR NEW.measurement_mode<>'unit')) BEGIN SELECT RAISE(ABORT,'INVALID_BUNDLE_COMPONENT'); END;
CREATE TRIGGER bundle_sale_definition_guard BEFORE INSERT ON order_item_bundle_components BEGIN SELECT RAISE(ABORT,'BUNDLE_DEFINITION_CHANGED') WHERE NOT EXISTS(SELECT 1 FROM order_items oi JOIN bundle_components bc ON bc.bundle_variant_id=oi.variant_id AND bc.organization_id=NEW.organization_id AND bc.component_variant_id=NEW.component_variant_id JOIN variants v ON v.id=bc.component_variant_id AND v.organization_id=bc.organization_id JOIN products p ON p.id=v.product_id AND p.organization_id=v.organization_id WHERE oi.id=NEW.order_item_id AND bc.quantity=NEW.quantity_per_bundle AND NEW.total_quantity=oi.quantity*bc.quantity AND p.status='active'); END;
