-- Shop experience: merchant-picked featured products and editable hero text. Additive only.
ALTER TABLE products ADD COLUMN shop_featured INTEGER NOT NULL DEFAULT 0 CHECK(shop_featured IN (0,1));
ALTER TABLE shop_settings ADD COLUMN hero_title TEXT NOT NULL DEFAULT '';
ALTER TABLE shop_settings ADD COLUMN hero_tagline TEXT NOT NULL DEFAULT '';
