-- +goose Up
-- Won't do (ADR 0035): a task closed without being done. It carries completed_at as its closing
-- time like a done one, so the archive index (ADR 0014) covers both closed statuses.
ALTER TABLE task DROP CONSTRAINT task_status_check;
ALTER TABLE task ADD CONSTRAINT task_status_check CHECK (status IN ('backlog', 'todo', 'done', 'note', 'wont_do'));
DROP INDEX task_archive_idx;
CREATE INDEX task_archive_idx ON task (workspace_id, completed_at DESC, id DESC)
    WHERE status IN ('done', 'wont_do') AND deleted_at IS NULL;

-- +goose Down
-- A won't-do task becomes done again (it already has completed_at).
UPDATE task SET status = 'done' WHERE status = 'wont_do';
ALTER TABLE task DROP CONSTRAINT task_status_check;
ALTER TABLE task ADD CONSTRAINT task_status_check CHECK (status IN ('backlog', 'todo', 'done', 'note'));
DROP INDEX task_archive_idx;
CREATE INDEX task_archive_idx ON task (workspace_id, completed_at DESC, id DESC)
    WHERE status = 'done' AND deleted_at IS NULL;
