-- Preserve historical codes. Fail closed if existing codes identify multiple variants.
CREATE TABLE variant_scan_codes (
 organization_id TEXT NOT NULL REFERENCES organizations(id),
 variant_id TEXT NOT NULL REFERENCES variants(id) ON DELETE CASCADE,
 kind TEXT NOT NULL CHECK(kind IN ('sku','primary','alias')),
 code TEXT NOT NULL CHECK(length(trim(code))>0),
 scan_key TEXT GENERATED ALWAYS AS (CASE WHEN length(trim(code))=13 AND substr(trim(code),1,1)='0' AND trim(code) NOT GLOB '*[^0-9]*' THEN substr(trim(code),2) ELSE lower(trim(code)) END) STORED,
 PRIMARY KEY(organization_id,variant_id,kind,code)
);
CREATE INDEX variant_scan_codes_lookup ON variant_scan_codes(organization_id,scan_key,variant_id);
CREATE TRIGGER variant_scan_codes_guard BEFORE INSERT ON variant_scan_codes BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM variants WHERE id=NEW.variant_id AND organization_id=NEW.organization_id) THEN RAISE(ABORT,'SCAN_CODE_SCOPE') END;
 SELECT CASE WHEN EXISTS(SELECT 1 FROM variant_scan_codes WHERE organization_id=NEW.organization_id AND scan_key=(CASE WHEN length(trim(NEW.code))=13 AND substr(trim(NEW.code),1,1)='0' AND trim(NEW.code) NOT GLOB '*[^0-9]*' THEN substr(trim(NEW.code),2) ELSE lower(trim(NEW.code)) END) AND variant_id<>NEW.variant_id) THEN RAISE(ABORT,'SCAN_CODE_CONFLICT') END;
 SELECT CASE WHEN NEW.kind='alias' AND (SELECT COUNT(*) FROM variant_scan_codes WHERE organization_id=NEW.organization_id AND variant_id=NEW.variant_id AND kind='alias')>=20 THEN RAISE(ABORT,'SCAN_ALIAS_LIMIT') END;
END;
CREATE TRIGGER variant_scan_codes_immutable BEFORE UPDATE ON variant_scan_codes BEGIN
 SELECT RAISE(ABORT,'SCAN_CODE_IMMUTABLE');
END;
INSERT INTO variant_scan_codes(organization_id,variant_id,kind,code) SELECT v.organization_id,v.id,'sku',v.sku FROM variants v WHERE v.sku IS NOT NULL AND trim(v.sku)<>'';
INSERT INTO variant_scan_codes(organization_id,variant_id,kind,code) SELECT v.organization_id,v.id,'primary',v.barcode FROM variants v WHERE v.barcode IS NOT NULL AND trim(v.barcode)<>'';
CREATE TRIGGER variant_scan_codes_insert AFTER INSERT ON variants BEGIN
 INSERT INTO variant_scan_codes(organization_id,variant_id,kind,code) SELECT NEW.organization_id,NEW.id,'sku',NEW.sku WHERE NEW.sku IS NOT NULL AND trim(NEW.sku)<>'';
 INSERT INTO variant_scan_codes(organization_id,variant_id,kind,code) SELECT NEW.organization_id,NEW.id,'primary',NEW.barcode WHERE NEW.barcode IS NOT NULL AND trim(NEW.barcode)<>'';
END;
CREATE TRIGGER variant_scan_codes_update AFTER UPDATE OF sku,barcode ON variants
 WHEN OLD.sku IS NOT NEW.sku OR OLD.barcode IS NOT NEW.barcode BEGIN
 DELETE FROM variant_scan_codes WHERE organization_id=OLD.organization_id AND variant_id=OLD.id AND kind IN ('sku','primary');
 INSERT INTO variant_scan_codes(organization_id,variant_id,kind,code) SELECT NEW.organization_id,NEW.id,'sku',NEW.sku WHERE NEW.sku IS NOT NULL AND trim(NEW.sku)<>'';
 INSERT INTO variant_scan_codes(organization_id,variant_id,kind,code) SELECT NEW.organization_id,NEW.id,'primary',NEW.barcode WHERE NEW.barcode IS NOT NULL AND trim(NEW.barcode)<>'';
END;
