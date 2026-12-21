-- Preserve issued identifiers. Only new conflicts are rejected.
CREATE INDEX scan_codes_plu_idx ON variant_scan_codes(organization_id,substr(scan_key,3,5))
 WHERE length(scan_key)=13 AND substr(scan_key,1,1)='2';

-- All three kinds (sku, primary, alias) participate in exact lookup.
CREATE VIEW exact_scale_codes AS
 SELECT organization_id,variant_id,kind,code,substr(scan_key,3,5) AS plu
 FROM variant_scan_codes
 WHERE length(scan_key)=13 AND substr(scan_key,1,1)='2' AND scan_key NOT GLOB '*[^0-9]*'
 AND (substr(scan_key,1,1)+3*substr(scan_key,2,1)+substr(scan_key,3,1)+3*substr(scan_key,4,1)
     +substr(scan_key,5,1)+3*substr(scan_key,6,1)+substr(scan_key,7,1)+3*substr(scan_key,8,1)
     +substr(scan_key,9,1)+3*substr(scan_key,10,1)+substr(scan_key,11,1)+3*substr(scan_key,12,1)
     +substr(scan_key,13,1))%10=0;

CREATE TRIGGER exact_code_reservation AFTER INSERT ON variant_scan_codes
 WHEN length(NEW.scan_key)=13 AND substr(NEW.scan_key,1,1)='2'
 AND EXISTS (
  SELECT 1 FROM exact_scale_codes e JOIN variants v ON v.organization_id=e.organization_id AND v.scale_plu=e.plu
  JOIN products p ON p.id=v.product_id AND p.organization_id=v.organization_id
  WHERE e.organization_id=NEW.organization_id AND e.variant_id=NEW.variant_id AND e.kind=NEW.kind AND e.code=NEW.code
    AND v.measurement_mode='weighted' AND p.status='active'
 )
 BEGIN SELECT RAISE(ABORT,'RESERVED_CODE'); END;

CREATE TRIGGER weighted_code_reservation BEFORE UPDATE OF measurement_mode,scale_plu ON variants
 WHEN NEW.measurement_mode='weighted' AND (OLD.measurement_mode IS NOT NEW.measurement_mode OR OLD.scale_plu IS NOT NEW.scale_plu)
 AND EXISTS (SELECT 1 FROM exact_scale_codes e WHERE e.organization_id=NEW.organization_id AND e.plu=NEW.scale_plu)
 BEGIN SELECT RAISE(ABORT,'RESERVED_CODE'); END;

CREATE TRIGGER weighted_code_insert BEFORE INSERT ON variants
 WHEN NEW.measurement_mode='weighted'
 AND EXISTS (SELECT 1 FROM exact_scale_codes e WHERE e.organization_id=NEW.organization_id AND e.plu=NEW.scale_plu)
 BEGIN SELECT RAISE(ABORT,'RESERVED_CODE'); END;

CREATE TRIGGER weighted_code_reactivation BEFORE UPDATE OF status ON products
 WHEN NEW.status='active' AND OLD.status<>'active' AND EXISTS (
  SELECT 1 FROM variants v JOIN exact_scale_codes e ON e.organization_id=v.organization_id AND e.plu=v.scale_plu
  WHERE v.product_id=NEW.id AND v.organization_id=NEW.organization_id AND v.measurement_mode='weighted'
 )
 BEGIN SELECT RAISE(ABORT,'RESERVED_CODE'); END;

-- Keep barcode approval separate from financial override tokens. A grant authorizes one exact link.
CREATE TABLE barcode_link_grants (
 token_hash TEXT PRIMARY KEY, organization_id TEXT NOT NULL REFERENCES organizations(id),
 manager_id TEXT NOT NULL REFERENCES users(id), actor_id TEXT NOT NULL REFERENCES users(id),
 auth_session_id TEXT NOT NULL REFERENCES auth_sessions(id), variant_id TEXT NOT NULL REFERENCES variants(id),
 barcode TEXT NOT NULL, expires_at INTEGER NOT NULL
);
CREATE INDEX barcode_link_expiry ON barcode_link_grants(organization_id,expires_at);
