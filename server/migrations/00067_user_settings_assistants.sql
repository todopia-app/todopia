-- +goose Up
-- What AI assistants may see of the life pages (ADR 0101): Money and the Journal are closed to them until the person
-- opens each.
ALTER TABLE user_settings
    ADD COLUMN assistants_money boolean NOT NULL DEFAULT false,
    ADD COLUMN assistants_journal boolean NOT NULL DEFAULT false;

-- +goose Down
ALTER TABLE user_settings
    DROP COLUMN assistants_money,
    DROP COLUMN assistants_journal;
