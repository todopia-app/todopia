-- +goose Up
CREATE TABLE list (
    id             uuid        PRIMARY KEY,
    workspace_id   uuid        NOT NULL REFERENCES workspace (id),
    parent_id      uuid        REFERENCES list (id),
    name           text        NOT NULL,
    color          text        NOT NULL DEFAULT '',
    emoji          text        NOT NULL DEFAULT '',
    sort_key       text        NOT NULL,
    kind           text        NOT NULL CHECK (kind IN ('inbox', 'custom')),
    created_at     timestamptz NOT NULL DEFAULT now(),
    updated_at     timestamptz NOT NULL DEFAULT now(),
    deleted_at     timestamptz,
    trash_batch_id uuid
);
CREATE UNIQUE INDEX list_one_inbox_per_workspace ON list (workspace_id) WHERE kind = 'inbox';
CREATE INDEX list_workspace_live_idx ON list (workspace_id) WHERE deleted_at IS NULL;
CREATE INDEX list_parent_id_idx ON list (parent_id);
CREATE INDEX list_trash_batch_idx ON list (trash_batch_id) WHERE trash_batch_id IS NOT NULL;

CREATE TABLE task (
    id             uuid        PRIMARY KEY,
    workspace_id   uuid        NOT NULL REFERENCES workspace (id),
    list_id        uuid        NOT NULL REFERENCES list (id),
    parent_task_id uuid        REFERENCES task (id),
    title          text        NOT NULL,
    description_md text        NOT NULL DEFAULT '',
    status         text        NOT NULL DEFAULT 'backlog' CHECK (status IN ('backlog', 'todo', 'done')),
    priority       smallint    NOT NULL DEFAULT 0 CHECK (priority BETWEEN 0 AND 3),
    sort_key       text        NOT NULL,
    completed_at   timestamptz,
    schedule_kind  text        NOT NULL DEFAULT 'none' CHECK (schedule_kind IN ('none', 'all_day', 'timed')),
    start_date     date,
    end_date       date,
    start_at       timestamptz,
    end_at         timestamptz,
    tz             text,
    created_at     timestamptz NOT NULL DEFAULT now(),
    updated_at     timestamptz NOT NULL DEFAULT now(),
    deleted_at     timestamptz,
    trash_batch_id uuid,
    CONSTRAINT task_schedule_invariants CHECK (
        (schedule_kind = 'none'
            AND start_date IS NULL AND end_date IS NULL
            AND start_at IS NULL AND end_at IS NULL AND tz IS NULL)
        OR (schedule_kind = 'all_day'
            AND start_date IS NOT NULL AND end_date IS NOT NULL AND end_date >= start_date
            AND start_at IS NULL AND end_at IS NULL AND tz IS NULL)
        OR (schedule_kind = 'timed'
            AND start_at IS NOT NULL AND end_at IS NOT NULL AND tz IS NOT NULL AND end_at > start_at
            AND start_date IS NULL AND end_date IS NULL)
    )
);
CREATE INDEX task_workspace_live_idx ON task (workspace_id) WHERE deleted_at IS NULL;
CREATE INDEX task_list_id_idx ON task (list_id);
CREATE INDEX task_parent_task_id_idx ON task (parent_task_id);
CREATE INDEX task_workspace_completed_idx ON task (workspace_id, completed_at);
CREATE INDEX task_trash_batch_idx ON task (trash_batch_id) WHERE trash_batch_id IS NOT NULL;

-- +goose Down
DROP TABLE task;
DROP TABLE list;
