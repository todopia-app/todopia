-- +goose Up
-- Server imports (ADR 0037). import_run records one import (or one undone import); import_entity
-- records what it created, by the source's own key, so a second import finds the lists, tags and
-- tasks of the first and "Undo import" knows what to delete.
CREATE TABLE import_run (
    id           uuid        PRIMARY KEY,
    workspace_id uuid        NOT NULL REFERENCES workspace (id) ON DELETE CASCADE,
    user_id      uuid        NOT NULL,
    source       text        NOT NULL,
    started_at   timestamptz NOT NULL,
    finished_at  timestamptz,
    -- The newest source row time this run saw: the next import takes only rows after it.
    watermark    timestamptz,
    summary      jsonb       NOT NULL DEFAULT '{}'::jsonb,
    undone_at    timestamptz
);
CREATE INDEX import_run_workspace_idx ON import_run (workspace_id, started_at DESC);

CREATE TABLE import_entity (
    run_id     uuid NOT NULL REFERENCES import_run (id) ON DELETE CASCADE,
    kind       text NOT NULL CHECK (kind IN ('list', 'tag', 'task')),
    entity_id  uuid NOT NULL,
    source_key text NOT NULL,
    PRIMARY KEY (run_id, kind, entity_id)
);
CREATE INDEX import_entity_source_key_idx ON import_entity (run_id, source_key);

-- The lowest sync_id a device may resume from: a device behind it resets instead of reading
-- thousands of deltas (ADR 0037). 0 = no reset has ever happened.
ALTER TABLE workspace ADD COLUMN reset_floor bigint NOT NULL DEFAULT 0;

-- +goose Down
ALTER TABLE workspace DROP COLUMN reset_floor;
DROP TABLE import_entity;
DROP TABLE import_run;
