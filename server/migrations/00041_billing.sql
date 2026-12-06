-- +goose Up
-- Billing (spec 2026-12-04-billing-design §5.11, ADR 0064). 00040 is the funnel branch's: whichever merges second
-- renumbers its files.
--
-- entitlement is the synced kind (ENTITY_KIND_ENTITLEMENT): one row per account, id = the user id, written only by
-- the server through the sync engine (change-logged, in the snapshot). It is never trashed or purged: it goes with
-- the account (the cascades), as user_settings does. access_until NULL = no end (LIFETIME, UNLIMITED); past = no
-- access. The plan strings mirror pb.Plan (sync/entity's enum map).
--
-- The rest is the billing block's server-only state: the account's billing facts, Paddle's subscriptions and
-- purchases, the webhook inbox and the lifecycle mail ledger. A purchase outlives its account (user_id SET NULL):
-- the Founding Lifetime ladder counts sales, and a deleted account does not undo a sale.

CREATE TABLE entitlement (
    id             uuid        PRIMARY KEY,
    workspace_id   uuid        NOT NULL UNIQUE REFERENCES workspace (id) ON DELETE CASCADE,
    user_id        uuid        NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
    plan           text        NOT NULL CHECK (plan IN ('trial', 'pro_monthly', 'pro_yearly', 'lifetime', 'unlimited')),
    access_until   timestamptz,
    renews         boolean     NOT NULL DEFAULT false,
    payment_failed boolean     NOT NULL DEFAULT false,
    trial_ends_at  timestamptz,
    created_at     timestamptz NOT NULL DEFAULT now(),
    updated_at     timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT entitlement_id_is_user CHECK (id = user_id)
);
-- The pauses (reminders, calendar jobs, purges) ask "which workspaces have no access" by access_until.
CREATE INDEX entitlement_access_until_idx ON entitlement (access_until);

-- One row per account: when its trial ends, a comped Lifetime, its Paddle customer, and how the row came to be
-- (a sign-up after billing shipped, or the start's reconcile of an older account: the personal mail goes only to
-- the former).
CREATE TABLE billing_account (
    user_id            uuid        PRIMARY KEY REFERENCES app_user (id) ON DELETE CASCADE,
    trial_ends_at      timestamptz NOT NULL,
    comp_lifetime      boolean     NOT NULL DEFAULT false,
    paddle_customer_id text        UNIQUE,
    source             text        NOT NULL CHECK (source IN ('signup', 'reconcile')),
    created_at         timestamptz NOT NULL DEFAULT now()
);

-- Paddle's subscriptions as last seen; a webhook older than last_event_at is ignored.
CREATE TABLE billing_subscription (
    paddle_subscription_id text        PRIMARY KEY,
    user_id                uuid        NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
    product                text        NOT NULL CHECK (product IN ('pro-monthly', 'pro-yearly')),
    -- Paddle's status (active, trialing, past_due, paused, canceled), kept as sent.
    status                 text        NOT NULL,
    period_ends_at         timestamptz,
    cancel_at              timestamptz,
    scheduled_cancel       boolean     NOT NULL DEFAULT false,
    last_event_at          timestamptz NOT NULL
);
CREATE INDEX billing_subscription_user_idx ON billing_subscription (user_id);

-- Completed transactions. The ladder's count is the paid Lifetime rows.
CREATE TABLE billing_purchase (
    paddle_transaction_id text        PRIMARY KEY,
    user_id               uuid        REFERENCES app_user (id) ON DELETE SET NULL,
    product               text        NOT NULL CHECK (product IN ('lifetime', 'pro-monthly', 'pro-yearly')),
    amount_minor          bigint      NOT NULL CHECK (amount_minor >= 0),
    currency              text        NOT NULL CHECK (char_length(currency) = 3),
    -- Paddle's transaction origin (web, subscription_recurring, …), kept as sent.
    origin                text        NOT NULL,
    status                text        NOT NULL CHECK (status IN ('paid', 'refunded')),
    created_at            timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX billing_purchase_product_status_idx ON billing_purchase (product, status);
CREATE INDEX billing_purchase_user_idx ON billing_purchase (user_id);

-- The webhook inbox: one row per Paddle event id, so a redelivery is a no-op.
CREATE TABLE billing_event (
    event_id     text        PRIMARY KEY,
    type         text        NOT NULL,
    occurred_at  timestamptz NOT NULL,
    received_at  timestamptz NOT NULL DEFAULT now(),
    payload      jsonb       NOT NULL,
    processed_at timestamptz,
    error        text
);

-- One row per account and kind (spec §5.8), so each mail goes at most once.
CREATE TABLE lifecycle_mail (
    user_id  uuid        NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
    kind     text        NOT NULL
        CHECK (kind IN ('personal_hello', 'activation_day1', 'activation_day3', 'trial_ending', 'trial_ended')),
    status   text        NOT NULL CHECK (status IN ('pending', 'sent', 'dropped', 'skipped')),
    attempts integer     NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    due_at   timestamptz NOT NULL,
    sent_at  timestamptz,
    PRIMARY KEY (user_id, kind)
);

-- "How did you hear about us?" (spec §5.9) and the lifecycle mail's one-click opt-out (spec §5.8).
ALTER TABLE app_user ADD COLUMN signup_source text;
ALTER TABLE app_user ADD COLUMN lifecycle_mail_off boolean NOT NULL DEFAULT false;

-- +goose Down
ALTER TABLE app_user DROP COLUMN lifecycle_mail_off;
ALTER TABLE app_user DROP COLUMN signup_source;
DROP TABLE lifecycle_mail;
DROP TABLE billing_event;
DROP TABLE billing_purchase;
DROP TABLE billing_subscription;
DROP TABLE billing_account;
DROP TABLE entitlement;
