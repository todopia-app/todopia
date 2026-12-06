-- Native OAuth handoff (ADR 0044): the OAuth callback of a native sign-in stores a single-use code here
-- instead of setting a session cookie; POST /api/auth/oauth/exchange deletes the row, checks the app's PKCE
-- verifier against challenge and mints a session. Server-only (never synced); rows live 60 seconds and
-- `worker prune` deletes expired ones; account deletion deletes the user's.

-- +goose Up
CREATE TABLE auth_handoff (
    code_hash  bytea       PRIMARY KEY, -- sha256 of the one-time code
    user_id    uuid        NOT NULL REFERENCES app_user (id),
    challenge  bytea       NOT NULL,    -- the app's S256 PKCE challenge, decoded (32 bytes)
    expires_at timestamptz NOT NULL
);
CREATE INDEX auth_handoff_user_idx ON auth_handoff (user_id);
CREATE INDEX auth_handoff_expires_idx ON auth_handoff (expires_at);

-- +goose Down
DROP TABLE auth_handoff;
