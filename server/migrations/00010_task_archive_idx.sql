-- +goose Up
-- The access path of GET /sync/archive (M4b, ADR 0014): a workspace's live done tasks, newest
-- completion first, keyset-paged on (completed_at, id).
CREATE INDEX task_archive_idx ON task (workspace_id, completed_at DESC, id DESC)
    WHERE status = 'done' AND deleted_at IS NULL;

-- +goose Down
DROP INDEX task_archive_idx;
