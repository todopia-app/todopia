-- +goose Up
-- Fractional base-62 sort keys are byte-ordered ("Z1" < "a1"); the database
-- default collation would order them case-insensitively.
ALTER TABLE list ALTER COLUMN sort_key TYPE text COLLATE "C";
ALTER TABLE task ALTER COLUMN sort_key TYPE text COLLATE "C";

-- +goose Down
ALTER TABLE list ALTER COLUMN sort_key TYPE text COLLATE "default";
ALTER TABLE task ALTER COLUMN sort_key TYPE text COLLATE "default";
