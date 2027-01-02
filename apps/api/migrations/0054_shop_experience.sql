-- Shop experience: merchant-picked featured products and editable hero text. Additive only.
ALTER TABLE products ADD COLUMN shop_featured INTEGER NOT NULL DEFAULT 0 CHECK(shop_featured IN (0,1));
ALTER TABLE shop_settings ADD COLUMN hero_title TEXT NOT NULL DEFAULT '';
ALTER TABLE shop_settings ADD COLUMN hero_tagline TEXT NOT NULL DEFAULT '';
-- Every shop list and filter count looks up variants by product; without this each lookup reads all of the shop's variants.
CREATE INDEX IF NOT EXISTS variants_product_idx ON variants(product_id,organization_id);
