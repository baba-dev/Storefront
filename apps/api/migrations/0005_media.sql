CREATE TABLE IF NOT EXISTS media_assets(
 id TEXT PRIMARY KEY,organization_id TEXT NOT NULL REFERENCES organizations(id),
 object_key TEXT NOT NULL UNIQUE,content_type TEXT NOT NULL,byte_size INTEGER NOT NULL,
 checksum TEXT NOT NULL,uploaded_by TEXT NOT NULL REFERENCES users(id),
 created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS media_assets_org_idx ON media_assets(organization_id,created_at);
ALTER TABLE products ADD COLUMN image_asset_id TEXT;
