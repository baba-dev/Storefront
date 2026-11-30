-- Do not apply old paid Woo orders to a newly activated Storefront stock baseline.
-- First activation sets this timestamp once; subsequent pause/resume preserves it.
ALTER TABLE woo_settings ADD COLUMN stock_cutover_at INTEGER;
