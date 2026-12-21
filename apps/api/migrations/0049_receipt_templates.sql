-- Nullable for existing merchants and older clients.
ALTER TABLE organizations ADD COLUMN receipt_template TEXT
  CHECK(receipt_template IS NULL OR json_valid(receipt_template));
ALTER TABLE stores ADD COLUMN phone TEXT CHECK(length(phone) <= 30);
ALTER TABLE stores ADD COLUMN email TEXT CHECK(length(email) <= 120);
ALTER TABLE stores ADD COLUMN website TEXT CHECK(length(website) <= 120);
