-- +goose Up
-- AI assistants spec §5: when the account first connected an assistant, so the funnel goal `assistant` is recorded once
-- per account (growth/funnel). Accounts that connected before this migration have no value and count once more.
ALTER TABLE app_user ADD COLUMN assistant_connected_at timestamptz;

-- +goose Down
ALTER TABLE app_user DROP COLUMN assistant_connected_at;
