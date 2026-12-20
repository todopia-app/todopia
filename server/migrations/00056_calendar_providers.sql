-- +goose Up
-- More calendar providers (spec 2026-12-20, ADR 0084): a calendar link and iCloud beside Google.
ALTER TABLE calendar_account DROP CONSTRAINT IF EXISTS calendar_account_provider_check;
ALTER TABLE calendar_account ADD CONSTRAINT calendar_account_provider_check CHECK (provider IN ('google', 'link', 'icloud'));

-- The provider's item an event came in (CalDAV: a series with its exceptions), replaced and deleted as one; '' for a
-- provider that names every event itself.
ALTER TABLE calendar_source_event ADD COLUMN item text NOT NULL DEFAULT '';
CREATE INDEX calendar_source_event_item_idx ON calendar_source_event (calendar_id, item) WHERE item <> '';

-- +goose Down
DROP INDEX calendar_source_event_item_idx;
ALTER TABLE calendar_source_event DROP COLUMN item;
-- The accounts of the other providers go with all they brought, and what they said leaves the change log. No PURGE is
-- logged (a migration does not write through the engine): a device keeps showing their events until it signs in anew.
UPDATE changes SET row = NULL WHERE row IS NOT NULL AND entity IN (7, 8, 9) AND entity_id IN (
    SELECT id FROM calendar_account WHERE provider <> 'google'
    UNION ALL SELECT c.id FROM external_calendar c JOIN calendar_account a ON a.id = c.account_id WHERE a.provider <> 'google'
    UNION ALL SELECT e.id FROM external_event e JOIN external_calendar c ON c.id = e.calendar_id
        JOIN calendar_account a ON a.id = c.account_id WHERE a.provider <> 'google');
DELETE FROM external_event WHERE calendar_id IN (SELECT c.id FROM external_calendar c JOIN calendar_account a ON a.id = c.account_id WHERE a.provider <> 'google');
DELETE FROM external_calendar WHERE account_id IN (SELECT id FROM calendar_account WHERE provider <> 'google');
DELETE FROM calendar_account WHERE provider <> 'google';
ALTER TABLE calendar_account DROP CONSTRAINT IF EXISTS calendar_account_provider_check;
ALTER TABLE calendar_account ADD CONSTRAINT calendar_account_provider_check CHECK (provider IN ('google'));
