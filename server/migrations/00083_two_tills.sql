-- +goose Up
-- Two tills (ADR 0113): todopia sells through Paddle, Chill Planner through Dodo Payments. Every stored event, purchase,
-- checkout and refund names its provider, and an id is one only together with it. The columns keep their first name,
-- paddle_transaction_id: for Dodo it is the payment's id (before the payment, our checkout's).
ALTER TABLE billing_event ADD COLUMN provider text NOT NULL DEFAULT 'paddle' CHECK (provider IN ('paddle', 'dodo'));
ALTER TABLE billing_event DROP CONSTRAINT billing_event_pkey;
ALTER TABLE billing_event ADD PRIMARY KEY (provider, event_id);

ALTER TABLE billing_purchase ADD COLUMN provider text NOT NULL DEFAULT 'paddle' CHECK (provider IN ('paddle', 'dodo'));
ALTER TABLE billing_purchase DROP CONSTRAINT billing_purchase_pkey;
ALTER TABLE billing_purchase ADD PRIMARY KEY (provider, paddle_transaction_id);

ALTER TABLE billing_guest_purchase ADD COLUMN provider text NOT NULL DEFAULT 'paddle' CHECK (provider IN ('paddle', 'dodo'));
ALTER TABLE billing_guest_purchase DROP CONSTRAINT billing_guest_purchase_pkey;
ALTER TABLE billing_guest_purchase ADD PRIMARY KEY (provider, paddle_transaction_id);

ALTER TABLE billing_refund_outbox ADD COLUMN provider text NOT NULL DEFAULT 'paddle' CHECK (provider IN ('paddle', 'dodo'));
ALTER TABLE billing_refund_outbox DROP CONSTRAINT billing_refund_outbox_pkey;
ALTER TABLE billing_refund_outbox ADD PRIMARY KEY (provider, paddle_transaction_id);

-- chill_provider: where the Chill was bought that an upgrade took off its price; it may be the other till.
ALTER TABLE billing_lifetime_checkout ADD COLUMN provider text NOT NULL DEFAULT 'paddle' CHECK (provider IN ('paddle', 'dodo'));
ALTER TABLE billing_lifetime_checkout ADD COLUMN chill_provider text NOT NULL DEFAULT 'paddle' CHECK (chill_provider IN ('paddle', 'dodo'));
ALTER TABLE billing_lifetime_checkout DROP CONSTRAINT billing_lifetime_checkout_pkey;
ALTER TABLE billing_lifetime_checkout ADD PRIMARY KEY (provider, paddle_transaction_id);

-- A checkout opened at Dodo, written before Dodo hears of it: its payment comes back with this id, and what it buys, for
-- whom and for how much is what stands here, never what the payment says. user_id NULL = bought before there is an account.
CREATE TABLE billing_dodo_checkout (
    id           uuid        PRIMARY KEY,
    user_id      uuid        REFERENCES app_user (id) ON DELETE CASCADE,
    product      text        NOT NULL CHECK (product IN ('chill', 'year-pass', 'lifetime')),
    amount_minor bigint      NOT NULL CHECK (amount_minor > 0),
    session_id   text        UNIQUE,
    -- The payment that paid it; another one for the same checkout is not it.
    payment_id   text        UNIQUE,
    created_at   timestamptz NOT NULL
);
CREATE INDEX billing_dodo_checkout_user_idx ON billing_dodo_checkout (user_id);

-- +goose Down
DROP TABLE billing_dodo_checkout;
DELETE FROM billing_lifetime_checkout WHERE provider <> 'paddle';
ALTER TABLE billing_lifetime_checkout DROP CONSTRAINT billing_lifetime_checkout_pkey;
ALTER TABLE billing_lifetime_checkout ADD PRIMARY KEY (paddle_transaction_id);
ALTER TABLE billing_lifetime_checkout DROP COLUMN chill_provider, DROP COLUMN provider;
DELETE FROM billing_refund_outbox WHERE provider <> 'paddle';
ALTER TABLE billing_refund_outbox DROP CONSTRAINT billing_refund_outbox_pkey;
ALTER TABLE billing_refund_outbox ADD PRIMARY KEY (paddle_transaction_id);
ALTER TABLE billing_refund_outbox DROP COLUMN provider;
DELETE FROM billing_guest_purchase WHERE provider <> 'paddle';
ALTER TABLE billing_guest_purchase DROP CONSTRAINT billing_guest_purchase_pkey;
ALTER TABLE billing_guest_purchase ADD PRIMARY KEY (paddle_transaction_id);
ALTER TABLE billing_guest_purchase DROP COLUMN provider;
DELETE FROM billing_purchase WHERE provider <> 'paddle';
ALTER TABLE billing_purchase DROP CONSTRAINT billing_purchase_pkey;
ALTER TABLE billing_purchase ADD PRIMARY KEY (paddle_transaction_id);
ALTER TABLE billing_purchase DROP COLUMN provider;
DELETE FROM billing_event WHERE provider <> 'paddle';
ALTER TABLE billing_event DROP CONSTRAINT billing_event_pkey;
ALTER TABLE billing_event ADD PRIMARY KEY (event_id);
ALTER TABLE billing_event DROP COLUMN provider;
