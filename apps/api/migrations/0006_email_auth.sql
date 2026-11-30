ALTER TABLE users ADD COLUMN email_verified_at INTEGER;
CREATE TABLE IF NOT EXISTS email_tokens(
 id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),
 token_hash TEXT NOT NULL UNIQUE,kind TEXT NOT NULL CHECK(kind IN ('verify','reset')),
 created_at INTEGER NOT NULL,expires_at INTEGER NOT NULL,used_at INTEGER
);
CREATE INDEX IF NOT EXISTS email_tokens_user_idx ON email_tokens(user_id,kind,expires_at);
