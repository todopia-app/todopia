-- +goose Up
-- A note (ADR 0030): a task with no lifecycle, never done and never scheduled.
ALTER TABLE task DROP CONSTRAINT task_status_check;
ALTER TABLE task ADD CONSTRAINT task_status_check CHECK (status IN ('backlog', 'todo', 'done', 'note'));

-- +goose Down
-- A note becomes a todo again (its other fields already satisfy the todo rules).
UPDATE task SET status = 'todo' WHERE status = 'note';
ALTER TABLE task DROP CONSTRAINT task_status_check;
ALTER TABLE task ADD CONSTRAINT task_status_check CHECK (status IN ('backlog', 'todo', 'done'));
