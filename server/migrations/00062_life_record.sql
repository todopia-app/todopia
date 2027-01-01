-- +goose Up
-- The life pages' records (ADR 0096): a habit, a book, a journal day. The server keeps the envelope and never reads
-- inside `data` (a JSON object as text; planner/liferecord checks that it is one). (collection, key) is not unique: two
-- devices offline may both create one key, and readers take the row that arrived last. Never trashed.
CREATE TABLE life_record (
    id           uuid        PRIMARY KEY,
    workspace_id uuid        NOT NULL REFERENCES workspace (id),
    collection   text        NOT NULL CHECK (collection IN ('habits', 'tx', 'books', 'goals', 'budgets', 'notes', 'board', 'doc', 'heat', 'moods')),
    key          text        NOT NULL CHECK (char_length(key) BETWEEN 1 AND 128),
    data         text        NOT NULL CHECK (octet_length(data) BETWEEN 2 AND 131072),
    created_at   timestamptz NOT NULL DEFAULT now(),
    updated_at   timestamptz NOT NULL DEFAULT now()
);
-- A workspace's records (the bootstrap, account deletion, the photos' daily check, the workspace foreign key).
CREATE INDEX life_record_workspace_idx ON life_record (workspace_id);

-- +goose Down
DROP TABLE life_record;
