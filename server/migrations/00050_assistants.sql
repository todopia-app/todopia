-- AI assistants' access (spec 2026-12-13-ai-assistants-design.md §3, ADR 0071): todopia is an OAuth 2.1
-- authorization server for its MCP endpoint. Server-only tables (never synced). Every secret (code, access and
-- refresh token) is stored as the sha256 of the whole prefixed string only. A grant and its tokens go with the
-- account (ON DELETE CASCADE from app_user and workspace); `worker prune` deletes the expired rows.

-- +goose Up
-- The assistants' OAuth clients: a Client ID Metadata Document fetched from its https client_id (kind 1, a cache row
-- until expires_at) or a dynamically registered client (kind 2, RFC 7591; client_id "tpcl_…", name self-declared).
CREATE TABLE assistant_client (
    id            uuid        PRIMARY KEY,
    client_id     text        NOT NULL UNIQUE,
    kind          smallint    NOT NULL CHECK (kind IN (1, 2)), -- 1 CIMD, 2 DCR
    name          text        NOT NULL,
    redirect_uris text[]      NOT NULL,
    logo_uri      text        NOT NULL DEFAULT '',
    fetched_at    timestamptz,
    expires_at    timestamptz,
    created_at    timestamptz NOT NULL DEFAULT now()
);

-- A checked authorization request waiting for the person's Allow or Cancel on the consent page (10 minutes). Allow
-- and Cancel delete it.
CREATE TABLE assistant_request (
    id           uuid        PRIMARY KEY,
    client_id    text        NOT NULL,
    redirect_uri text        NOT NULL,
    state        text        NOT NULL,
    resource     text        NOT NULL,
    challenge    bytea       NOT NULL, -- the client's S256 PKCE challenge, decoded (32 bytes)
    scopes       text[]      NOT NULL, -- the scopes asked for
    expires_at   timestamptz NOT NULL
);
CREATE INDEX assistant_request_expires_idx ON assistant_request (expires_at);

-- A connection: what the person allowed one assistant. A hosted assistant (a non-loopback redirect) has at most one
-- per account, replaced on reconnect; an assistant on a computer (a loopback redirect) gets one per approval. zone is
-- the browser's IANA zone at Allow ('' when unknown). expires_at = last_used_at + 90 days (idle expiry).
CREATE TABLE assistant_grant (
    id           uuid        PRIMARY KEY,
    user_id      uuid        NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
    workspace_id uuid        NOT NULL REFERENCES workspace (id) ON DELETE CASCADE,
    client_id    text        NOT NULL,
    client_name  text        NOT NULL,
    hosted       boolean     NOT NULL,
    known        text        NOT NULL DEFAULT '', -- the known assistant's key the consent page showed (R41)
    scopes       text[]      NOT NULL,
    zone         text        NOT NULL DEFAULT '',
    created_at   timestamptz NOT NULL,
    last_used_at timestamptz NOT NULL,
    expires_at   timestamptz NOT NULL
);
CREATE UNIQUE INDEX assistant_grant_hosted_idx ON assistant_grant (user_id, client_id) WHERE hosted;
CREATE INDEX assistant_grant_user_idx ON assistant_grant (user_id);
CREATE INDEX assistant_grant_workspace_idx ON assistant_grant (workspace_id);
CREATE INDEX assistant_grant_expires_idx ON assistant_grant (expires_at);

-- A single-use authorization code (60 seconds) carrying the approval itself: the token exchange creates the grant
-- from it (or replaces the account's hosted grant of the same client), so no grant exists before the exchange.
CREATE TABLE assistant_code (
    id           uuid        PRIMARY KEY,
    hash         bytea       NOT NULL UNIQUE,
    user_id      uuid        NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
    workspace_id uuid        NOT NULL REFERENCES workspace (id) ON DELETE CASCADE,
    client_id    text        NOT NULL,
    client_name  text        NOT NULL,
    hosted       boolean     NOT NULL,
    known        text        NOT NULL DEFAULT '',
    scopes       text[]      NOT NULL, -- the scopes granted
    zone         text        NOT NULL DEFAULT '',
    redirect_uri text        NOT NULL,
    challenge    bytea       NOT NULL,
    expires_at   timestamptz NOT NULL
);
CREATE INDEX assistant_code_user_idx ON assistant_code (user_id);
CREATE INDEX assistant_code_workspace_idx ON assistant_code (workspace_id);
CREATE INDEX assistant_code_expires_idx ON assistant_code (expires_at);

-- A grant's access (kind 1, 1 hour) and refresh (kind 2) tokens. A refresh token rotates on every use: rotated_at is
-- set and the row stays until expires_at so its reuse is detected. parent_id is the refresh token whose rotation
-- minted this one (NULL for the exchange's pair); no foreign key, since a rotated parent may be pruned before its
-- live children. superseded_at marks a refresh token whose pair a retry of its parent (within the grace) replaced:
-- its access token is deleted, the refresh token stays as a revoked marker, and presenting it revokes the grant.
CREATE TABLE assistant_token (
    id            uuid        PRIMARY KEY,
    hash          bytea       NOT NULL UNIQUE,
    grant_id      uuid        NOT NULL REFERENCES assistant_grant (id) ON DELETE CASCADE,
    kind          smallint    NOT NULL CHECK (kind IN (1, 2)), -- 1 access, 2 refresh
    parent_id     uuid,
    expires_at    timestamptz NOT NULL,
    rotated_at    timestamptz,
    superseded_at timestamptz
);
CREATE INDEX assistant_token_grant_idx ON assistant_token (grant_id);
CREATE INDEX assistant_token_parent_idx ON assistant_token (parent_id);
CREATE INDEX assistant_token_expires_idx ON assistant_token (expires_at);

-- +goose Down
DROP TABLE assistant_token;
DROP TABLE assistant_code;
DROP TABLE assistant_grant;
DROP TABLE assistant_request;
DROP TABLE assistant_client;
