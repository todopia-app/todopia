-- +goose Up
-- The welcome tour (onboarding spec §5): a new account's row is written pending (planner/settings.Defaults) and the
-- client clears it when the tour closes. Every row that exists here defaults to false, as does a client's cached copy
-- that predates the field (it has no delta to learn otherwise): accounts from before the release never see the tour.
ALTER TABLE user_settings ADD COLUMN onboarding_pending boolean NOT NULL DEFAULT false;

-- +goose Down
ALTER TABLE user_settings DROP COLUMN onboarding_pending;
