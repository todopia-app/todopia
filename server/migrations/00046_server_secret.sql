-- +goose Up
-- Secrets a server makes for itself when its config sets none (the mail opt-out key on a self-host).
CREATE TABLE server_secret (
    name       text PRIMARY KEY,
    value      bytea NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

-- +goose Down
DROP TABLE server_secret;
