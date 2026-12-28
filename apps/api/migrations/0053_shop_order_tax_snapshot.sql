-- What a shop order line needs to become an order line when payment is confirmed, fixed at placement. Additive only.
-- Order totals are not stored: they follow from the lines and the delivery fee, and a shop total is never cash-rounded.
ALTER TABLE shop_order_items ADD COLUMN tax_mode TEXT NOT NULL DEFAULT 'exclusive' CHECK(tax_mode IN ('exclusive','inclusive'));
ALTER TABLE shop_order_items ADD COLUMN tax_rate_bps INTEGER NOT NULL DEFAULT 0 CHECK(tax_rate_bps BETWEEN 0 AND 10000);
ALTER TABLE shop_order_items ADD COLUMN taxable_minor INTEGER NOT NULL DEFAULT 0 CHECK(taxable_minor >= 0);
ALTER TABLE shop_order_items ADD COLUMN tax_minor INTEGER NOT NULL DEFAULT 0 CHECK(tax_minor >= 0);
ALTER TABLE shop_order_items ADD COLUMN price_basis_quantity INTEGER NOT NULL DEFAULT 1 CHECK(price_basis_quantity > 0);
ALTER TABLE shop_order_items ADD COLUMN unit TEXT NOT NULL DEFAULT 'pcs';
-- Only for untracked items. The cost of a tracked line is on its shop_reserve movement.
ALTER TABLE shop_order_items ADD COLUMN untracked_unit_cost_minor INTEGER CHECK(untracked_unit_cost_minor >= 0);
ALTER TABLE shop_order_items ADD COLUMN untracked_cogs_minor INTEGER CHECK(untracked_cogs_minor >= 0);

-- Lines placed before this file: whatever was charged above unit price x quantity is tax that was added on top.
UPDATE shop_order_items SET tax_minor=MAX(0,line_total_minor-unit_price_minor*quantity),
  taxable_minor=MIN(line_total_minor,unit_price_minor*quantity);
