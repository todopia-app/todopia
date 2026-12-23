-- +goose Up
-- The Lifetime offer has shown itself once to this account (client-side; false = not yet).
ALTER TABLE user_settings ADD COLUMN lifetime_offer_seen boolean NOT NULL DEFAULT false;

-- +goose Down
ALTER TABLE user_settings DROP COLUMN lifetime_offer_seen;
