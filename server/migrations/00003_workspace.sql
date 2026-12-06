-- +goose Up
CREATE TABLE workspace (
    id           uuid        PRIMARY KEY,
    name         text        NOT NULL,
    kind         text        NOT NULL CHECK (kind = 'personal'),
    owner_id     uuid        NOT NULL REFERENCES app_user (id),
    last_sync_id bigint      NOT NULL DEFAULT 0,
    created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE member (
    workspace_id uuid NOT NULL REFERENCES workspace (id),
    user_id      uuid NOT NULL REFERENCES app_user (id),
    role         text NOT NULL CHECK (role = 'owner'),
    PRIMARY KEY (workspace_id, user_id)
);
CREATE INDEX member_user_id_idx ON member (user_id);

-- +goose Down
DROP TABLE member;
DROP TABLE workspace;
