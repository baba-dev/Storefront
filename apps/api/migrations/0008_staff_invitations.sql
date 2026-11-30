CREATE TABLE IF NOT EXISTS team_invitations(
 id TEXT PRIMARY KEY,organization_id TEXT NOT NULL REFERENCES organizations(id),
 inviter_id TEXT NOT NULL REFERENCES users(id),email TEXT NOT NULL,
 role TEXT NOT NULL CHECK(role IN ('manager','cashier','inventory')),
 token_hash TEXT NOT NULL UNIQUE,
 created_at INTEGER NOT NULL,expires_at INTEGER NOT NULL,accepted_at INTEGER
);
CREATE INDEX IF NOT EXISTS team_invitations_org_idx ON team_invitations(organization_id,created_at);
CREATE UNIQUE INDEX IF NOT EXISTS team_invitations_active_unique
ON team_invitations(organization_id,email) WHERE accepted_at IS NULL;
