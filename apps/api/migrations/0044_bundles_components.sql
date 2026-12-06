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
