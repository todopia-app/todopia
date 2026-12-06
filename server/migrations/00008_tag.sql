-- +goose Up
CREATE TABLE tag (
    id             uuid        PRIMARY KEY,
    workspace_id   uuid        NOT NULL REFERENCES workspace (id),
    name           text        NOT NULL,
    color          text        NOT NULL DEFAULT '',
    sort_key       text        NOT NULL COLLATE "C",
    created_at     timestamptz NOT NULL DEFAULT now(),
    updated_at     timestamptz NOT NULL DEFAULT now(),
    deleted_at     timestamptz,
    trash_batch_id uuid
);
CREATE INDEX tag_workspace_live_idx ON tag (workspace_id) WHERE deleted_at IS NULL;
CREATE INDEX tag_trash_batch_idx ON tag (trash_batch_id) WHERE trash_batch_id IS NOT NULL;

-- A link is immutable and never trashed (no deleted_at / trash_batch_id). The cascades are a
-- safety net: every purge that reaches a link goes through the sync codec so the change log
-- records it.
CREATE TABLE task_tag (
    id           uuid        PRIMARY KEY,
    workspace_id uuid        NOT NULL REFERENCES workspace (id),
    task_id      uuid        NOT NULL REFERENCES task (id) ON DELETE CASCADE,
    tag_id       uuid        NOT NULL REFERENCES tag (id) ON DELETE CASCADE,
    created_at   timestamptz NOT NULL DEFAULT now(),
    updated_at   timestamptz NOT NULL DEFAULT now(),
    UNIQUE (task_id, tag_id)
);
CREATE INDEX task_tag_tag_id_idx ON task_tag (tag_id);

-- +goose Down
DROP TABLE task_tag;
DROP TABLE tag;
