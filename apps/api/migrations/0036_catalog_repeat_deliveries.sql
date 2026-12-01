-- PR-K3: separately authorized, repeatable physical deliveries without weakening
-- the canonical re-upload/resume manifest. This migration is append-only.
ALTER TABLE catalog_import_jobs ADD COLUMN source_job_id TEXT REFERENCES catalog_import_jobs(id);
ALTER TABLE catalog_import_jobs ADD COLUMN delivery_reference TEXT;
ALTER TABLE catalog_import_jobs ADD COLUMN delivery_reference_key TEXT;

-- The same tenant + original completed source + supplier delivery reference
-- always resolves to one durable job, including simultaneous browser tabs.
-- A genuinely new physical shipment requires a different reference.
CREATE UNIQUE INDEX IF NOT EXISTS catalog_import_delivery_reference_unique
  ON catalog_import_jobs(organization_id,source_job_id,delivery_reference_key)
  WHERE source_job_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS catalog_import_jobs_source_idx
  ON catalog_import_jobs(organization_id,source_job_id,created_at DESC)
  WHERE source_job_id IS NOT NULL;
