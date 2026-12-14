-- The AI assistants' action log (spec 2026-12-13-ai-assistants-design.md §4, ADR 0072): one row per write tool call
-- that changed something, written by an engine hook (assistants/actions) in the push's own transaction. Server-only
-- (never synced). steps is the JSON list of the call's root rows, each with its row before (none for a create or a
-- restore) and after as protojson of a sync.v1.Change. Kept 30 days (`worker prune`), deleted with the account.
-- grant_id goes NULL when the grant does (a hosted assistant's reconnect replaces its grant): the action keeps its
-- client_id and client_name, so it stays undoable and shown.

-- +goose Up
CREATE TABLE assistant_action (
    id           uuid        PRIMARY KEY,
    user_id      uuid        NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
    workspace_id uuid        NOT NULL REFERENCES workspace (id) ON DELETE CASCADE,
    grant_id     uuid        REFERENCES assistant_grant (id) ON DELETE SET NULL,
    client_id    text        NOT NULL,
    client_name  text        NOT NULL,
    known        text        NOT NULL DEFAULT '', -- the known assistant's key the grant carried at the time (R42)
    tool         text        NOT NULL,
    summary      text        NOT NULL,
    titles       text[]      NOT NULL,
    steps        jsonb       NOT NULL,
    created_at   timestamptz NOT NULL,
    undone_at    timestamptz
);
CREATE INDEX assistant_action_user_idx ON assistant_action (user_id, created_at DESC, id DESC);
CREATE INDEX assistant_action_grant_idx ON assistant_action (grant_id);
CREATE INDEX assistant_action_workspace_idx ON assistant_action (workspace_id);
CREATE INDEX assistant_action_created_idx ON assistant_action (created_at);

-- +goose Down
DROP TABLE assistant_action;
