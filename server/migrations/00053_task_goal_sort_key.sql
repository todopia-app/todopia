-- +goose Up
-- The steps' own order (goals spec §6.2, ADR 0069): a fractional key ordering a goal's open steps, independent of the
-- list's sort_key and the header's; '' = never ordered. Expand only.
ALTER TABLE task ADD COLUMN goal_sort_key text NOT NULL DEFAULT '';

-- +goose Down
ALTER TABLE task DROP COLUMN goal_sort_key;
