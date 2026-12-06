-- +goose Up
-- The lifecycle mail loop (billing spec §5.8). A claimed send holds its row until claimed_until (a lease, as the
-- reminder loop's): no other pass retries it meanwhile, and a crash between the send and its mark lets a later pass
-- try again after it. NULL = never claimed.
ALTER TABLE lifecycle_mail ADD COLUMN claimed_until timestamptz;

-- The loop's per-minute reads: the sign-ups of the last days (the personal and activation mail), the trials that
-- end around now (the trial notices) and the mail sent this UTC day (the cap).
CREATE INDEX billing_account_signup_created_idx ON billing_account (created_at) WHERE source = 'signup';
CREATE INDEX billing_account_trial_ends_idx ON billing_account (trial_ends_at);
CREATE INDEX lifecycle_mail_sent_at_idx ON lifecycle_mail (sent_at) WHERE status = 'sent';

-- The Lifetime transactions this server opened (billing spec §5.5, Checkout): only these grant a Lifetime, so Paddle.js
-- opened by hand on a catalog price of the Lifetime product grants nothing. Kept, like billing_purchase, when the
-- account is deleted.
CREATE TABLE billing_lifetime_checkout (
    paddle_transaction_id text        PRIMARY KEY,
    user_id               uuid        REFERENCES app_user (id) ON DELETE SET NULL,
    amount_minor          bigint      NOT NULL CHECK (amount_minor > 0),
    created_at            timestamptz NOT NULL
);

-- The outbox of Paddle subscriptions to cancel at once because their account was deleted (identity enqueues them in
-- the deletion's transaction; billing drains it after the commit, retrying transient failures). No FK: the rows
-- outlive the account they came from.
CREATE TABLE billing_cancel_outbox (
    paddle_subscription_id text        PRIMARY KEY,
    attempts               integer     NOT NULL DEFAULT 0,
    not_before             timestamptz NOT NULL DEFAULT now(),
    created_at             timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX billing_cancel_outbox_not_before_idx ON billing_cancel_outbox (not_before);

-- The webhook's lookups of earlier adjustments in the event inbox (BillingTransactionRefundsBefore,
-- BillingAdjustmentApprovedBefore): partial expression indexes matching the queries' expressions and predicate, so a
-- growing billing_event is never scanned whole per event.
CREATE INDEX billing_event_adjustment_transaction_idx ON billing_event ((payload -> 'data' ->> 'transaction_id'))
    WHERE type LIKE 'adjustment.%';
CREATE INDEX billing_event_adjustment_id_idx ON billing_event ((payload -> 'data' ->> 'id'))
    WHERE type LIKE 'adjustment.%';

-- +goose Down
DROP INDEX billing_event_adjustment_id_idx;
DROP INDEX billing_event_adjustment_transaction_idx;
DROP TABLE billing_cancel_outbox;
DROP TABLE billing_lifetime_checkout;
DROP INDEX lifecycle_mail_sent_at_idx;
DROP INDEX billing_account_trial_ends_idx;
DROP INDEX billing_account_signup_created_idx;
ALTER TABLE lifecycle_mail DROP COLUMN claimed_until;
