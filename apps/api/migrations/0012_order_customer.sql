-- Link optional customer to sales without changing existing orders.
ALTER TABLE orders ADD COLUMN customer_id TEXT REFERENCES customers(id);
CREATE INDEX IF NOT EXISTS orders_org_customer_idx ON orders(organization_id,customer_id,created_at);
