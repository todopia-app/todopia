-- +goose Up
-- Pay first (spec 2027-01-01-two-levels-two-sites §3, ADR 0111): Chill bought before there is an account.
--
-- One row per transaction opened without an account, or paid without one. status: open (the checkout was opened), waiting
-- (paid, no account has taken it), taken (an account has it, as its billing_purchase), refunded (refunded, charged back or
-- a second payment before anybody took it). email is who paid by Paddle's word, kept only while the purchase waits;
-- claim_hash is sha256 of the cookie of the browser that opened the checkout; user_id is the account that took it, or that
-- this browser signed in to while it was still open.
CREATE TABLE billing_guest_purchase (
    paddle_transaction_id text        PRIMARY KEY,
    claim_hash            bytea,
    status                text        NOT NULL CHECK (status IN ('open', 'waiting', 'taken', 'refunded')),
    email                 citext,
    amount_minor          bigint      CHECK (amount_minor >= 0),
    currency              text        CHECK (char_length(currency) = 3),
    origin                text,
    paid_at               timestamptz,
    user_id               uuid        REFERENCES app_user (id) ON DELETE SET NULL,
    created_at            timestamptz NOT NULL,
    -- The one mail that says where to sign in: NULL = none due (sent, or not waiting).
    mail_not_before       timestamptz,
    mail_attempts         integer     NOT NULL DEFAULT 0,
    CONSTRAINT billing_guest_purchase_paid CHECK (status <> 'waiting' OR (amount_minor IS NOT NULL AND currency IS NOT NULL AND paid_at IS NOT NULL)),
    CONSTRAINT billing_guest_purchase_email CHECK (status = 'waiting' OR email IS NULL)
);
CREATE INDEX billing_guest_purchase_email_idx ON billing_guest_purchase (email) WHERE status = 'waiting';
CREATE INDEX billing_guest_purchase_claim_idx ON billing_guest_purchase (claim_hash);
CREATE INDEX billing_guest_purchase_user_idx ON billing_guest_purchase (user_id);

-- Payments for something already owned, to be refunded at Paddle (ids only; the billing_cancel_outbox's pattern).
CREATE TABLE billing_refund_outbox (
    paddle_transaction_id text        PRIMARY KEY,
    attempts              integer     NOT NULL DEFAULT 0,
    not_before            timestamptz NOT NULL,
    created_at            timestamptz NOT NULL
);

-- +goose Down
DROP TABLE billing_refund_outbox;
DROP TABLE billing_guest_purchase;
