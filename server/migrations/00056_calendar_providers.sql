-- +goose Up
-- More calendar providers (spec 2026-12-20, ADR 0084): a calendar link and iCloud beside Google.
ALTER TABLE calendar_account DROP CONSTRAINT IF EXISTS calendar_account_provider_check;
ALTER TABLE calendar_account ADD CONSTRAINT calendar_account_provider_check CHECK (provider IN ('google', 'link', 'icloud'));

-- +goose Down
-- The accounts of the other providers go with all they brought, as a disconnect does.
DELETE FROM external_event WHERE calendar_id IN (SELECT c.id FROM external_calendar c JOIN calendar_account a ON a.id = c.account_id WHERE a.provider <> 'google');
DELETE FROM external_calendar WHERE account_id IN (SELECT id FROM calendar_account WHERE provider <> 'google');
DELETE FROM calendar_account WHERE provider <> 'google';
ALTER TABLE calendar_account DROP CONSTRAINT IF EXISTS calendar_account_provider_check;
ALTER TABLE calendar_account ADD CONSTRAINT calendar_account_provider_check CHECK (provider IN ('google'));
