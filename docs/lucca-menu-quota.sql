CREATE TABLE IF NOT EXISTS quota (
    bucket TEXT NOT NULL,
    subject TEXT NOT NULL,
    hits INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    PRIMARY KEY (bucket, subject)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS quota_expires ON quota(expires_at);
