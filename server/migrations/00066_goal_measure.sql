-- +goose Up
-- One kind of goal (spec 2027-01-01-one-goal-design.md §3, ADR 0100): how a goal is measured, its reason and its life area.
-- Every goal so far is a number without either.
ALTER TABLE goal
    ADD COLUMN measure text NOT NULL DEFAULT 'number' CHECK (measure IN ('number', 'steps')),
    ADD COLUMN why     text NOT NULL DEFAULT '',
    ADD COLUMN area    text NOT NULL DEFAULT '';

-- +goose Down
ALTER TABLE goal DROP COLUMN area, DROP COLUMN why, DROP COLUMN measure;
