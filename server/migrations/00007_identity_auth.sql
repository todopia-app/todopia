-- Identity auth: passwords, OAuth identities, emailed one-time codes. Server-only (never synced).

-- +goose Up
ALTER TABLE app_user ADD COLUMN password_hash text; -- NULL: no password (OAuth-only)

CREATE TABLE oauth_identity (
    provider   text        NOT NULL CHECK (provider IN ('google', 'github', 'linkedin')),
    subject    text        NOT NULL,
    user_id    uuid        NOT NULL REFERENCES app_user (id),
    email      citext      NOT NULL, -- verified email at link time; informational
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (provider, subject)
);
CREATE INDEX oauth_identity_user_idx ON oauth_identity (user_id);

CREATE TABLE email_token (
    email                 citext      NOT NULL,
    purpose               text        NOT NULL CHECK (purpose IN ('signup', 'reset', 'delete')),
    code_hash             bytea       NOT NULL, -- sha256(salt || code)
    salt                  bytea       NOT NULL, -- 16 random bytes
    attempts              int         NOT NULL DEFAULT 0,
    sent_at               timestamptz NOT NULL,
    expires_at            timestamptz NOT NULL,
    pending_password_hash text,                 -- signup only
    PRIMARY KEY (email, purpose)
);
CREATE INDEX email_token_expires_idx ON email_token (expires_at);

-- +goose Down
DROP TABLE email_token;
DROP TABLE oauth_identity;
ALTER TABLE app_user DROP COLUMN password_hash;
