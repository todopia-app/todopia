-- Identity: users and cookie sessions. "user" is a reserved word in Postgres, hence app_user.

-- +goose Up
CREATE EXTENSION IF NOT EXISTS citext;

CREATE TABLE app_user (
    id         uuid        PRIMARY KEY,
    email      citext      NOT NULL UNIQUE,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE session (
    token_hash   bytea       PRIMARY KEY, -- sha256 of the cookie token
    user_id      uuid        NOT NULL REFERENCES app_user (id),
    created_at   timestamptz NOT NULL DEFAULT now(),
    expires_at   timestamptz NOT NULL,
    last_seen_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX session_expires_at_idx ON session (expires_at);

-- +goose Down
DROP TABLE session;
DROP TABLE app_user;
-- The citext extension is left installed: it may be shared and is harmless.
