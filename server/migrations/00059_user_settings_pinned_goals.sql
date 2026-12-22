-- +goose Up
-- The goals shown in the top bar, in their order, three at most (ADR 0090). pinned_goal_id stays, the first of them: a
-- pinned_goal_id that is not the first was written alone by an older client, and is then the only goal shown.
ALTER TABLE user_settings ADD COLUMN pinned_goal_ids uuid[] NOT NULL DEFAULT '{}';

-- +goose Down
ALTER TABLE user_settings DROP COLUMN pinned_goal_ids;
