# Showcase outlet seed

Deterministic generated SQL for five fully populated outlets (toys, grocery, 3-store mall, pharmacy, electronics with serials and warranty). 30 days of orders, returns, closed shifts, purchase orders, batches and serials.

- `generate.mjs`: pure generator (`buildOutlet(key, nowEpoch)`, `attachStatements(email)`). No dependencies.
- `write-sql.mjs <outDir> [nowEpoch]`: writes one `.sql` file per outlet.
- `local-rehearsal.py`: applies all migrations to in-memory SQLite, runs the seed with triggers on, and reports failures and an estimated rows-written figure.

## Apply
Org ids are fixed (`d3a10000-0000-4000-8000-00000000000N`), so a re-run can detect existing outlets. Apply with `wrangler d1 execute <db> --remote --file <outlet>.sql`, or send the statements in chunks of about 90 KB.

## Attach a real login
Seeded staff cannot log in (`password_hash` is NULL). To open the outlets, register normally, then run `attachStatements(email)` to add that account as owner of all five orgs.

## Undo
Refund payouts cannot be deleted, so restore with D1 Time Travel to a bookmark taken before seeding.

## Free tier
About 52k rows written for all five outlets (limit 100k per day). Reads are not affected.
