-- +goose Up
-- Two sites on one server (spec 2027-01-01-two-levels-two-sites §2, ADR 0111).
--
-- app_user.site: the site the account was made on (platform/site's key), for the mail the server sends by itself. Every
-- account so far is todopia's.
ALTER TABLE app_user ADD COLUMN site text NOT NULL DEFAULT 'todopia' CHECK (site IN ('todopia', 'chill'));
-- user_settings.life_pages: the life pages beside the calendar; 0 = never chosen (reads as off), 1 = on, 2 = off. It takes
-- the place of nav_hidden (00064), which no client reads any more.
ALTER TABLE user_settings ADD COLUMN life_pages smallint NOT NULL DEFAULT 0 CHECK (life_pages BETWEEN 0 AND 2);
-- Sign-in by a code alone.
ALTER TABLE email_token DROP CONSTRAINT email_token_purpose_check;
ALTER TABLE email_token ADD CONSTRAINT email_token_purpose_check CHECK (purpose IN ('signup', 'reset', 'delete', 'signin'));
-- 'pay_first': an account of a site that sells before there is an account. It starts without a trial (trial_ends_at is its
-- creation) and gets none of the trial's mail.
ALTER TABLE billing_account DROP CONSTRAINT billing_account_source_check;
ALTER TABLE billing_account ADD CONSTRAINT billing_account_source_check CHECK (source IN ('signup', 'reconcile', 'pay_first'));

-- +goose Down
UPDATE billing_account SET source = 'reconcile' WHERE source = 'pay_first';
ALTER TABLE billing_account DROP CONSTRAINT billing_account_source_check;
ALTER TABLE billing_account ADD CONSTRAINT billing_account_source_check CHECK (source IN ('signup', 'reconcile'));
DELETE FROM email_token WHERE purpose = 'signin';
ALTER TABLE email_token DROP CONSTRAINT email_token_purpose_check;
ALTER TABLE email_token ADD CONSTRAINT email_token_purpose_check CHECK (purpose IN ('signup', 'reset', 'delete'));
ALTER TABLE user_settings DROP COLUMN life_pages;
ALTER TABLE app_user DROP COLUMN site;
