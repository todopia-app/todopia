-- +goose Up
-- The header order (spec 2026-11-18, ADR 0021): a fractional key ordering the calendar header bars
-- that start on the same day, independent of the list's sort_key; '' = never ordered. Expand only.
ALTER TABLE task ADD COLUMN header_sort_key text NOT NULL DEFAULT '';

-- +goose Down
ALTER TABLE task DROP COLUMN header_sort_key;
