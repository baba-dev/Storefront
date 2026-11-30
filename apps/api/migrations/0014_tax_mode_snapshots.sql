-- Tax mode is a per-variant price interpretation, snapshotted on each order line.
-- Existing products and orders remain tax-exclusive; no historical amounts are recalculated.
ALTER TABLE variants ADD COLUMN tax_mode TEXT NOT NULL DEFAULT 'exclusive'
 CHECK(tax_mode IN('exclusive','inclusive'));
ALTER TABLE order_items ADD COLUMN tax_mode TEXT NOT NULL DEFAULT 'exclusive'
 CHECK(tax_mode IN('exclusive','inclusive'));
ALTER TABLE order_items ADD COLUMN taxable_minor INTEGER NOT NULL DEFAULT 0
 CHECK(taxable_minor>=0);
UPDATE order_items SET taxable_minor=total_minor-tax_minor
 WHERE tax_mode='exclusive';
