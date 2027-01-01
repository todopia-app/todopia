-- +goose Up
-- Chill, a second level of access bought once (spec 2027-01-01-two-levels-two-sites, ADR 0110).
--
-- entitlement.full_until: the end of the full version on an account whose access goes on after it at the Chill level
-- (access_until is NULL there); NULL = the level is full while there is access. A workspace has no full version at @now
-- when access_until or full_until is at or before it.
ALTER TABLE entitlement ADD COLUMN full_until timestamptz;
ALTER TABLE entitlement DROP CONSTRAINT entitlement_plan_check;
ALTER TABLE entitlement ADD CONSTRAINT entitlement_plan_check CHECK (plan IN
    ('trial', 'pro_monthly', 'pro_yearly', 'lifetime', 'unlimited', 'year_pass', 'chill'));
ALTER TABLE billing_purchase DROP CONSTRAINT billing_purchase_product_check;
ALTER TABLE billing_purchase ADD CONSTRAINT billing_purchase_product_check CHECK (product IN
    ('lifetime', 'pro-monthly', 'pro-yearly', 'year-pass', 'chill'));
-- The Chill purchase a Lifetime checkout took off its price (an upgrade); NULL = the whole price.
ALTER TABLE billing_lifetime_checkout ADD COLUMN chill_transaction_id text;

-- +goose Down
ALTER TABLE billing_lifetime_checkout DROP COLUMN chill_transaction_id;
DELETE FROM billing_purchase WHERE product = 'chill';
ALTER TABLE billing_purchase DROP CONSTRAINT billing_purchase_product_check;
ALTER TABLE billing_purchase ADD CONSTRAINT billing_purchase_product_check CHECK (product IN
    ('lifetime', 'pro-monthly', 'pro-yearly', 'year-pass'));
-- A Chill account falls back to its trial row; the next recompute writes it from the facts.
UPDATE entitlement SET plan = 'trial', access_until = coalesce(full_until, now()) WHERE plan = 'chill';
UPDATE entitlement SET access_until = full_until WHERE full_until IS NOT NULL;
ALTER TABLE entitlement DROP CONSTRAINT entitlement_plan_check;
ALTER TABLE entitlement ADD CONSTRAINT entitlement_plan_check CHECK (plan IN
    ('trial', 'pro_monthly', 'pro_yearly', 'lifetime', 'unlimited', 'year_pass'));
ALTER TABLE entitlement DROP COLUMN full_until;
