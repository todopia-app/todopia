-- +goose Up
-- Pay once (spec 2026-12-21-pay-once-pricing-design, ADR 0088): the one-time year pass. Its purchase is a
-- billing_purchase of product 'year-pass' (created_at is the payment's time, Paddle's occurred_at), its plan the
-- entitlement's 'year_pass'. The pass mail (pass_ending, pass_ended) goes once per end of access: lifecycle_mail is
-- keyed by its ends_at too (the epoch for every other kind, which goes once per account).
ALTER TABLE entitlement DROP CONSTRAINT entitlement_plan_check;
ALTER TABLE entitlement ADD CONSTRAINT entitlement_plan_check CHECK (plan IN
    ('trial', 'pro_monthly', 'pro_yearly', 'lifetime', 'unlimited', 'year_pass'));
ALTER TABLE billing_purchase DROP CONSTRAINT billing_purchase_product_check;
ALTER TABLE billing_purchase ADD CONSTRAINT billing_purchase_product_check CHECK (product IN
    ('lifetime', 'pro-monthly', 'pro-yearly', 'year-pass'));
CREATE INDEX billing_purchase_user_product_idx ON billing_purchase (user_id, product) WHERE status = 'paid';
ALTER TABLE lifecycle_mail DROP CONSTRAINT lifecycle_mail_kind_check;
ALTER TABLE lifecycle_mail ADD CONSTRAINT lifecycle_mail_kind_check CHECK (kind IN
    ('personal_hello', 'activation_day1', 'activation_day3', 'quiet_day3', 'quiet_day6', 'quiet_day9',
     'trial_ending', 'trial_ended', 'pass_ending', 'pass_ended'));
ALTER TABLE lifecycle_mail ADD COLUMN ends_at timestamptz NOT NULL DEFAULT '1970-01-01T00:00:00Z';
ALTER TABLE lifecycle_mail DROP CONSTRAINT lifecycle_mail_pkey;
ALTER TABLE lifecycle_mail ADD PRIMARY KEY (user_id, kind, ends_at);

-- +goose Down
DELETE FROM lifecycle_mail WHERE kind LIKE 'pass\_%';
ALTER TABLE lifecycle_mail DROP CONSTRAINT lifecycle_mail_pkey;
ALTER TABLE lifecycle_mail ADD PRIMARY KEY (user_id, kind);
ALTER TABLE lifecycle_mail DROP COLUMN ends_at;
ALTER TABLE lifecycle_mail DROP CONSTRAINT lifecycle_mail_kind_check;
ALTER TABLE lifecycle_mail ADD CONSTRAINT lifecycle_mail_kind_check CHECK (kind IN
    ('personal_hello', 'activation_day1', 'activation_day3', 'quiet_day3', 'quiet_day6', 'quiet_day9',
     'trial_ending', 'trial_ended'));
DROP INDEX billing_purchase_user_product_idx;
DELETE FROM billing_purchase WHERE product = 'year-pass';
ALTER TABLE billing_purchase DROP CONSTRAINT billing_purchase_product_check;
ALTER TABLE billing_purchase ADD CONSTRAINT billing_purchase_product_check CHECK (product IN
    ('lifetime', 'pro-monthly', 'pro-yearly'));
-- A pass's account falls back to its trial row; the next recompute writes it from the facts.
UPDATE entitlement SET plan = 'trial' WHERE plan = 'year_pass';
ALTER TABLE entitlement DROP CONSTRAINT entitlement_plan_check;
ALTER TABLE entitlement ADD CONSTRAINT entitlement_plan_check CHECK (plan IN
    ('trial', 'pro_monthly', 'pro_yearly', 'lifetime', 'unlimited'));
