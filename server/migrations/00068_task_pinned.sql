-- +goose Up
-- One kind of note (spec 2027-01-01-one-note-design.md §3, ADR 0102): a note kept before the others on the Notes page.
ALTER TABLE task ADD COLUMN pinned boolean NOT NULL DEFAULT false;

-- +goose Down
ALTER TABLE task DROP COLUMN pinned;
