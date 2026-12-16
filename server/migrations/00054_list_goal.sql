-- +goose Up
-- A list's goal (spec 2026-12-16-list-goal-design.md, ADR 0075): the default goal of its tasks. No foreign key, as
-- task.goal_id: a link to a trashed goal stays and reads as none; the goal's PURGE clears it through the sync codec.
ALTER TABLE list ADD COLUMN goal_id uuid;
CREATE INDEX list_goal_idx ON list (goal_id) WHERE goal_id IS NOT NULL;

-- +goose Down
DROP INDEX list_goal_idx;
ALTER TABLE list DROP COLUMN goal_id;
