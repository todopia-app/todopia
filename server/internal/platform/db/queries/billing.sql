-- Billing (spec 2026-12-04-billing-design, ADR 0064). The entitlement rows are read and written by sync/entity's
-- codec (and read by the bootstrap); the billing block's own tables by the billing block.

-- name: GetEntitlement :one
SELECT * FROM entitlement WHERE id = $1;

-- name: GetEntitlementByWorkspace :one
SELECT * FROM entitlement WHERE workspace_id = $1;

-- name: InsertEntitlement :exec
INSERT INTO entitlement (id, workspace_id, user_id, plan, access_until, renews, payment_failed, trial_ends_at, full_until,
    created_at, updated_at)
VALUES (@id, @workspace_id, @user_id, @plan, @access_until, @renews, @payment_failed, @trial_ends_at, @full_until,
    @created_at, @updated_at);

-- name: UpdateEntitlement :exec
UPDATE entitlement SET plan = @plan, access_until = @access_until, renews = @renews, payment_failed = @payment_failed,
    trial_ends_at = @trial_ends_at, full_until = @full_until, updated_at = @updated_at
WHERE id = @id;

-- name: EntitlementPlanAt :one
-- The account's plan at @now as the file quota reads it: a full version that has ended on an account with Chill reads as
-- chill (ADR 0110).
SELECT (CASE WHEN full_until <= @now::timestamptz THEN 'chill' ELSE plan END)::text AS plan FROM entitlement WHERE id = @id;

-- name: EntitlementsForBootstrap :many
SELECT * FROM entitlement WHERE workspace_id = $1 ORDER BY id;

-- name: UsersWithoutEntitlement :many
-- Every account's personal workspace that has no entitlement row yet (billing's reconcile at start).
SELECT w.owner_id AS user_id, w.id AS workspace_id FROM workspace w
WHERE w.kind = 'personal' AND NOT EXISTS (SELECT 1 FROM entitlement e WHERE e.workspace_id = w.id)
ORDER BY w.created_at, w.id;

-- name: EntitlementsNotUnlimited :many
-- Every row a start with billing off turns into UNLIMITED.
SELECT * FROM entitlement WHERE plan <> 'unlimited' ORDER BY id;

-- name: GetBillingAccount :one
SELECT * FROM billing_account WHERE user_id = $1;

-- name: InsertBillingAccount :execrows
-- An account's billing row (sign-up or the start's reconcile); a second insert for the same account is a no-op.
INSERT INTO billing_account (user_id, trial_ends_at, source, created_at)
VALUES (@user_id, @trial_ends_at, @source, @created_at)
ON CONFLICT (user_id) DO NOTHING;

-- name: SetBillingCompLifetime :exec
UPDATE billing_account SET comp_lifetime = true WHERE user_id = $1;

-- name: HasPaidLifetime :one
-- A paid, unrefunded Lifetime purchase of the account.
SELECT EXISTS (
    SELECT 1 FROM billing_purchase WHERE user_id = $1 AND product = 'lifetime' AND status = 'paid'
) AS has;

-- name: HasPaidPass :one
-- A paid, unrefunded year pass of the account (ADR 0088).
SELECT EXISTS (
    SELECT 1 FROM billing_purchase WHERE user_id = $1 AND product = 'year-pass' AND status = 'paid'
) AS has;

-- name: PaidPassTimes :many
-- The payment times of the account's paid, unrefunded year passes, oldest first (created_at is Paddle's occurred_at).
SELECT created_at FROM billing_purchase WHERE user_id = $1 AND product = 'year-pass' AND status = 'paid'
ORDER BY created_at, paddle_transaction_id;

-- name: PaidChillOfUser :one
-- The account's paid, unrefunded Chill purchase, the first one (ADR 0110): what an upgrade takes off the Lifetime's price.
SELECT * FROM billing_purchase WHERE user_id = $1 AND product = 'chill' AND status = 'paid'
ORDER BY created_at, paddle_transaction_id LIMIT 1;

-- name: BillingSubscriptionsOfUser :many
SELECT * FROM billing_subscription WHERE user_id = $1 ORDER BY paddle_subscription_id;

-- name: UsersWithoutBillingAccount :many
-- Every account's personal workspace whose owner has no billing_account row (billing's reconcile at a billing-on start).
SELECT w.owner_id AS user_id, w.id AS workspace_id FROM workspace w
WHERE w.kind = 'personal' AND NOT EXISTS (SELECT 1 FROM billing_account b WHERE b.user_id = w.owner_id)
ORDER BY w.created_at, w.id;

-- name: UnlimitedEntitlements :many
-- The rows a billing-off period left (billing's reconcile at a billing-on start recomputes them).
SELECT user_id, workspace_id FROM entitlement WHERE plan = 'unlimited' ORDER BY id;

-- name: InsertBillingEvent :execrows
-- Paddle's webhook inbox (spec §5.6): a redelivered event id inserts nothing, so the caller acknowledges it and
-- does nothing else.
INSERT INTO billing_event (provider, event_id, type, occurred_at, received_at, payload, processed_at, error)
VALUES (@provider, @event_id, @type, @occurred_at, @received_at, @payload, @processed_at, @error)
ON CONFLICT (provider, event_id) DO NOTHING;

-- name: BillingAdjustmentApprovedBefore :one
-- Whether an earlier stored event already reported this adjustment approved (the funnel's Refunded once per refund).
SELECT EXISTS (
    SELECT 1 FROM billing_event
    WHERE provider = @provider AND type LIKE 'adjustment.%' AND event_id <> @event_id
      AND payload -> 'data' ->> 'id' = @adjustment_id::text AND payload -> 'data' ->> 'status' = 'approved'
) AS seen;

-- name: GetBillingAccountByCustomer :one
SELECT * FROM billing_account WHERE paddle_customer_id = $1;

-- name: SetBillingCustomer :exec
-- The account's Paddle customer, found or created by the server's checkout from the account's own address; never
-- replaced, never moved off another account (the column is unique). Webhooks never bind one.
UPDATE billing_account SET paddle_customer_id = @paddle_customer_id
WHERE billing_account.user_id = @user_id AND billing_account.paddle_customer_id IS NULL
  AND NOT EXISTS (SELECT 1 FROM billing_account o WHERE o.paddle_customer_id = @paddle_customer_id);

-- name: InsertLifetimeCheckout :exec
-- A Lifetime transaction this server opened for an account at a price (Checkout).
INSERT INTO billing_lifetime_checkout (provider, paddle_transaction_id, user_id, amount_minor, chill_provider, chill_transaction_id, created_at)
VALUES (@provider, @paddle_transaction_id, @user_id, @amount_minor, @chill_provider, @chill_transaction_id, @created_at);

-- name: PaidUpgradeOfChill :one
-- The paid Lifetime that took this Chill purchase off its price, if any (ADR 0110).
SELECT p.paddle_transaction_id FROM billing_lifetime_checkout c
JOIN billing_purchase p ON p.provider = c.provider AND p.paddle_transaction_id = c.paddle_transaction_id AND p.status = 'paid'
WHERE c.chill_provider = @chill_provider AND c.chill_transaction_id = @chill_transaction_id::text
ORDER BY p.created_at LIMIT 1;

-- name: UpgradedChillRefunded :one
-- Whether the Chill purchase a Lifetime checkout took off its price is no longer paid.
SELECT EXISTS (SELECT 1 FROM billing_lifetime_checkout c JOIN billing_purchase p ON p.provider = c.chill_provider AND p.paddle_transaction_id = c.chill_transaction_id
    WHERE c.provider = @provider AND c.paddle_transaction_id = @paddle_transaction_id AND p.status = 'refunded');

-- name: LifetimeCheckoutOpened :one
-- Whether this server opened the Lifetime transaction for the account: only then does it grant the Lifetime.
SELECT EXISTS (SELECT 1 FROM billing_lifetime_checkout WHERE provider = @provider AND paddle_transaction_id = @paddle_transaction_id AND user_id = @user_id);

-- name: InsertBillingPurchase :execrows
-- A completed transaction (paid, or refunded when its refund arrived first); a second event for it inserts nothing.
INSERT INTO billing_purchase (provider, paddle_transaction_id, user_id, product, amount_minor, currency, origin, status, created_at)
VALUES (@provider, @paddle_transaction_id, @user_id, @product, @amount_minor, @currency, @origin, @status, @created_at)
ON CONFLICT (provider, paddle_transaction_id) DO NOTHING;

-- name: BillingTransactionRefundsBefore :one
-- The approved refunds and chargebacks of a transaction stored before its transaction.completed (Paddle does not
-- deliver in order): whether one is full, and the largest amount in minor units.
SELECT coalesce(bool_or(payload -> 'data' ->> 'type' = 'full'), false)::boolean AS full,
       coalesce(max((payload -> 'data' -> 'totals' ->> 'total')::bigint), 0)::bigint AS largest
FROM billing_event
WHERE provider = @provider AND type LIKE 'adjustment.%' AND payload -> 'data' ->> 'transaction_id' = @transaction_id::text
  AND payload -> 'data' ->> 'status' = 'approved' AND payload -> 'data' ->> 'action' IN ('refund', 'chargeback')
  AND payload -> 'data' -> 'totals' ->> 'total' ~ '^[0-9]{1,18}$';

-- name: GetBillingPurchase :one
SELECT * FROM billing_purchase WHERE provider = @provider AND paddle_transaction_id = @paddle_transaction_id;

-- name: RefundBillingPurchase :execrows
-- A purchase fully refunded or charged back; the ladder's seat returns.
UPDATE billing_purchase SET status = 'refunded' WHERE provider = @provider AND paddle_transaction_id = @paddle_transaction_id AND status = 'paid';

-- name: CountPaidLifetime :one
-- The Founding Lifetime ladder's count: the paid, unrefunded Lifetime purchases.
SELECT count(*) FROM billing_purchase WHERE product = 'lifetime' AND status = 'paid';

-- name: UpsertBillingSubscription :execrows
-- A subscription as an event shows it; an event older than the one that last wrote the row changes nothing.
INSERT INTO billing_subscription (paddle_subscription_id, user_id, product, status, period_ends_at, cancel_at,
    scheduled_cancel, last_event_at)
VALUES (@paddle_subscription_id, @user_id, @product, @status, @period_ends_at, @cancel_at, @scheduled_cancel, @last_event_at)
ON CONFLICT (paddle_subscription_id) DO UPDATE SET
    user_id = EXCLUDED.user_id, product = EXCLUDED.product, status = EXCLUDED.status,
    period_ends_at = EXCLUDED.period_ends_at, cancel_at = EXCLUDED.cancel_at,
    scheduled_cancel = EXCLUDED.scheduled_cancel, last_event_at = EXCLUDED.last_event_at
WHERE billing_subscription.last_event_at <= EXCLUDED.last_event_at;

-- name: SetBillingSubscriptionCancelScheduled :exec
-- Our own cancel at the period's end (a Lifetime bought over a running subscription), until Paddle's event says so.
UPDATE billing_subscription SET scheduled_cancel = true WHERE paddle_subscription_id = $1;

-- name: LifecycleCandidates :many
-- The lifecycle mail due at @now and not older than @since (billing spec §5.8), not yet sent, dropped or skipped,
-- with the facts its condition reads: the personal and activation mail of sign-ups (source 'signup', never the
-- reconcile's older accounts), the two trial notices of every account with a trial end; a pending row only once
-- its claim's lease has run out. "Activated" is the funnel's app_user.activated_at (growth/funnel: the first live,
-- scheduled non-note task or an import that created rows; set once, never cleared). The quiet-user nudges (sign-up
-- + 3, 6 and 9 days) read the latest activity (the later of the sessions' last_seen_at, which only HTTP requests refresh, and the
-- latest client push to the owner's workspace, applied_mutation.created_at, which a long-lived sync WebSocket writes; the
-- change log is not read: the server writes it too, a calendar sync every few minutes) and the latest quiet nudge sent.
-- Every candidate carries the latest weekly report sent (notify/weekly's weekly_report): no two retention mails within
-- 24 hours (retention e-mail spec). The year pass notices (ADR 0088) come from a year_pass entitlement's end of access
-- (access_until: the stacked chain's end, never an inner pass's) and carry it as ends_at, their row's key part; every
-- other kind carries the epoch (once per account). An account with Chill keeps its access after the pass (access_until
-- NULL, ADR 0110): it gets no pass notice, the app says what pauses. The mail's words are
-- todopia's: an account made on another site gets none (ADR 0111).
WITH due AS (
    SELECT ba.user_id, k.kind::text AS kind, ba.created_at + k.delay AS due_at, ba.trial_ends_at,
        '1970-01-01T00:00:00Z'::timestamptz AS ends_at
    FROM billing_account ba
    CROSS JOIN (VALUES ('personal_hello', interval '30 minutes'), ('activation_day1', interval '24 hours'),
        ('activation_day3', interval '72 hours'), ('quiet_day3', interval '72 hours'), ('quiet_day6', interval '144 hours'),
        ('quiet_day9', interval '216 hours')) AS k (kind, delay)
    WHERE ba.source = 'signup' AND ba.created_at > sqlc.arg(since)::timestamptz - interval '216 hours'
      AND ba.created_at <= sqlc.arg(now)::timestamptz
    UNION ALL
    SELECT ba.user_id, k.kind::text, ba.trial_ends_at - k.lead_by, ba.trial_ends_at, '1970-01-01T00:00:00Z'::timestamptz
    FROM billing_account ba
    CROSS JOIN (VALUES ('trial_ending', interval '3 days'), ('trial_ended', interval '0')) AS k (kind, lead_by)
    WHERE ba.source <> 'pay_first' AND ba.trial_ends_at > sqlc.arg(since)::timestamptz AND ba.trial_ends_at <= sqlc.arg(now)::timestamptz + interval '3 days'
    UNION ALL
    SELECT e.user_id, k.kind::text, e.access_until - k.lead_by, NULL::timestamptz, e.access_until
    FROM entitlement e
    CROSS JOIN (VALUES ('pass_ending', interval '7 days'), ('pass_ended', interval '0')) AS k (kind, lead_by)
    WHERE e.plan = 'year_pass' AND e.access_until > sqlc.arg(since)::timestamptz
      AND e.access_until <= sqlc.arg(now)::timestamptz + interval '7 days'
)
SELECT d.user_id, d.kind, d.due_at::timestamptz AS due_at, d.trial_ends_at, d.ends_at::timestamptz AS ends_at, u.email::text AS email,
    u.lifecycle_mail_off, coalesce(e.plan, '')::text AS plan, coalesce(m.attempts, 0)::int AS attempts,
    ((d.kind LIKE 'activation\_%' OR d.kind LIKE 'quiet\_%') AND u.activated_at IS NOT NULL)::boolean AS activated,
    greatest((SELECT max(s.last_seen_at) FROM session s WHERE s.user_id = d.user_id),
        (SELECT max(am.created_at) FROM applied_mutation am JOIN workspace w ON w.id = am.workspace_id
         WHERE w.owner_id = d.user_id))::timestamptz AS last_activity_at,
    (SELECT max(lm.sent_at) FROM lifecycle_mail lm
        WHERE lm.user_id = d.user_id AND lm.kind LIKE 'quiet\_%' AND lm.status = 'sent')::timestamptz AS last_quiet_sent_at,
    (SELECT max(wr.sent_at) FROM weekly_report wr
        WHERE wr.user_id = d.user_id AND wr.status = 'sent')::timestamptz AS last_weekly_sent_at
FROM due d
JOIN app_user u ON u.id = d.user_id
LEFT JOIN entitlement e ON e.id = d.user_id
LEFT JOIN lifecycle_mail m ON m.user_id = d.user_id AND m.kind = d.kind AND m.ends_at = d.ends_at
WHERE u.site = 'todopia' AND d.due_at <= sqlc.arg(now)::timestamptz AND d.due_at > sqlc.arg(since)::timestamptz
  AND (m.user_id IS NULL OR (m.status = 'pending' AND (m.claimed_until IS NULL OR m.claimed_until <= sqlc.arg(now)::timestamptz)))
ORDER BY d.due_at, d.user_id, d.kind;

-- name: CountLifecycleSentSince :one
-- The lifecycle mail sent since @since (the start of the UTC day: the daily cap). Sign-up codes are not in it.
SELECT count(*) FROM lifecycle_mail WHERE status = 'sent' AND sent_at >= @since;

-- name: ClaimLifecycleMail :execrows
-- Claims one send of an account's mail until @claimed_until (the lease): the first by inserting its row, a retry
-- by counting the attempt it saw once the last claim's lease has run out. A row another pass holds, sent, dropped or
-- skipped claims nothing (0 rows).
INSERT INTO lifecycle_mail (user_id, kind, ends_at, status, attempts, due_at, claimed_until)
VALUES (@user_id, @kind, @ends_at, 'pending', 1, @due_at, @claimed_until)
ON CONFLICT (user_id, kind, ends_at) DO UPDATE SET attempts = lifecycle_mail.attempts + 1, claimed_until = EXCLUDED.claimed_until
WHERE lifecycle_mail.status = 'pending' AND lifecycle_mail.attempts = @seen_attempts::int
  AND (lifecycle_mail.claimed_until IS NULL OR lifecycle_mail.claimed_until <= @now::timestamptz);

-- name: MarkLifecycleMailSent :exec
UPDATE lifecycle_mail SET status = 'sent', sent_at = @sent_at WHERE user_id = @user_id AND kind = @kind AND ends_at = @ends_at;

-- name: CloseLifecycleMail :exec
-- Ends an account's mail of a kind for good without sending it: 'dropped' (its condition is gone, it is too late or
-- its sends are spent) or 'skipped' (the personal mail over the day's cap). A sent row stays sent.
INSERT INTO lifecycle_mail (user_id, kind, ends_at, status, attempts, due_at)
VALUES (@user_id, @kind, @ends_at, @status, 0, @due_at)
ON CONFLICT (user_id, kind, ends_at) DO UPDATE SET status = EXCLUDED.status WHERE lifecycle_mail.status = 'pending';

-- name: SetLifecycleMailOff :exec
-- The one-click opt-out of the personal and activation mail.
UPDATE app_user SET lifecycle_mail_off = true WHERE id = $1;

-- name: ClaimBillingCancels :many
-- Due cancels of deleted accounts' subscriptions, moved to @retry_at while this pass works on them.
WITH picked AS MATERIALIZED (
    SELECT o.paddle_subscription_id FROM billing_cancel_outbox o WHERE o.not_before <= @now::timestamptz
    ORDER BY o.not_before LIMIT 50
    FOR UPDATE SKIP LOCKED
)
UPDATE billing_cancel_outbox b SET not_before = @retry_at::timestamptz
FROM picked WHERE b.paddle_subscription_id = picked.paddle_subscription_id
RETURNING b.paddle_subscription_id, b.attempts;

-- name: DeleteBillingCancel :exec
DELETE FROM billing_cancel_outbox WHERE paddle_subscription_id = $1;

-- name: RetryBillingCancel :exec
UPDATE billing_cancel_outbox SET attempts = attempts + 1, not_before = @not_before WHERE paddle_subscription_id = @paddle_subscription_id;

-- name: LockBillingEmail :exec
-- Serializes, for one address, a purchase without an account and the creation of the account with it (spec
-- 2027-01-01-two-levels-two-sites §3): whichever comes second sees the first.
SELECT pg_advisory_xact_lock(hashtextextended('billing-email:' || lower(@email::text), 0));

-- name: InsertGuestCheckout :exec
INSERT INTO billing_guest_purchase (provider, paddle_transaction_id, claim_hash, status, created_at)
VALUES (@provider, @paddle_transaction_id, @claim_hash, 'open', @created_at);

-- name: GetGuestPurchase :one
SELECT * FROM billing_guest_purchase WHERE provider = @provider AND paddle_transaction_id = @paddle_transaction_id;

-- name: GuestPurchasesOfClaim :many
-- What the browser with this cookie bought or is buying: the paid ones first, then the newest.
SELECT * FROM billing_guest_purchase WHERE claim_hash = @claim_hash
ORDER BY (status = 'waiting') DESC, (status = 'taken') DESC, created_at DESC;

-- name: GuestPaid :execrows
-- A payment without an account waits (or is recorded refunded); 0 = the transaction was taken or settled already.
INSERT INTO billing_guest_purchase AS g (provider, paddle_transaction_id, status, email, amount_minor, currency, origin, paid_at, created_at, mail_not_before)
VALUES (@provider, @paddle_transaction_id, @status, sqlc.narg(email), @amount_minor, @currency, @origin, @paid_at, @created_at, @mail_not_before)
ON CONFLICT (provider, paddle_transaction_id) DO UPDATE SET status = EXCLUDED.status, email = EXCLUDED.email, amount_minor = EXCLUDED.amount_minor,
    currency = EXCLUDED.currency, origin = EXCLUDED.origin, paid_at = EXCLUDED.paid_at, mail_not_before = EXCLUDED.mail_not_before
WHERE g.status = 'open' AND g.user_id IS NULL;

-- name: GuestWaitingFor :many
-- The purchases waiting for the address, oldest first, locked: the account being made takes them.
SELECT * FROM billing_guest_purchase WHERE email = @email AND status = 'waiting' ORDER BY paid_at, paddle_transaction_id FOR UPDATE;

-- name: GuestWaitingOfClaim :many
SELECT * FROM billing_guest_purchase WHERE claim_hash = @claim_hash AND status = 'waiting' ORDER BY paid_at, paddle_transaction_id FOR UPDATE;

-- name: TakeGuestPurchase :exec
UPDATE billing_guest_purchase SET status = 'taken', user_id = @user_id, email = NULL, mail_not_before = NULL
WHERE provider = @provider AND paddle_transaction_id = @paddle_transaction_id AND status IN ('open', 'waiting');

-- name: BindOpenGuestCheckouts :exec
-- The browser signed in before its payment's event came: the payment is this account's when it does.
UPDATE billing_guest_purchase SET user_id = @user_id WHERE claim_hash = @claim_hash AND status = 'open' AND user_id IS NULL;

-- name: RefundGuestPurchase :execrows
UPDATE billing_guest_purchase SET status = 'refunded', email = NULL, mail_not_before = NULL
WHERE provider = @provider AND paddle_transaction_id = @paddle_transaction_id AND status IN ('open', 'waiting');

-- name: GuestTakenBy :many
SELECT * FROM billing_guest_purchase WHERE user_id = $1 AND status = 'taken' ORDER BY paid_at, paddle_transaction_id;

-- name: DeleteStaleGuestCheckouts :exec
-- Checkouts nobody paid. A payment that comes even later still waits under its address: only the cookie's tie is gone.
DELETE FROM billing_guest_purchase WHERE status = 'open' AND created_at < @before;

-- name: ClaimGuestMails :many
-- The due mails of purchases still waiting, moved to @retry_at while this pass works on them.
WITH picked AS MATERIALIZED (
    SELECT g.provider, g.paddle_transaction_id FROM billing_guest_purchase g
    WHERE g.status = 'waiting' AND g.email IS NOT NULL AND g.mail_not_before <= @now::timestamptz
    ORDER BY g.mail_not_before LIMIT 50
    FOR UPDATE SKIP LOCKED
)
UPDATE billing_guest_purchase b SET mail_not_before = @retry_at::timestamptz, mail_attempts = b.mail_attempts + 1
FROM picked WHERE b.provider = picked.provider AND b.paddle_transaction_id = picked.paddle_transaction_id
RETURNING b.provider, b.paddle_transaction_id, b.email::text AS email, b.mail_attempts;

-- name: SetGuestMail :exec
-- NULL = sent, or given up.
UPDATE billing_guest_purchase SET mail_not_before = sqlc.narg(mail_not_before)::timestamptz WHERE provider = @provider AND paddle_transaction_id = @paddle_transaction_id AND status = 'waiting';

-- name: InsertBillingRefund :exec
INSERT INTO billing_refund_outbox (provider, paddle_transaction_id, not_before, created_at) VALUES (@provider, @paddle_transaction_id, @now, @now)
ON CONFLICT (provider, paddle_transaction_id) DO NOTHING;

-- name: ClaimBillingRefunds :many
WITH picked AS MATERIALIZED (
    SELECT o.provider, o.paddle_transaction_id FROM billing_refund_outbox o WHERE o.not_before <= @now::timestamptz
    ORDER BY o.not_before LIMIT 50
    FOR UPDATE SKIP LOCKED
)
UPDATE billing_refund_outbox b SET not_before = @retry_at::timestamptz
FROM picked WHERE b.provider = picked.provider AND b.paddle_transaction_id = picked.paddle_transaction_id
RETURNING b.provider, b.paddle_transaction_id, b.attempts;

-- name: DeleteBillingRefund :exec
DELETE FROM billing_refund_outbox WHERE provider = @provider AND paddle_transaction_id = @paddle_transaction_id;

-- name: RetryBillingRefund :exec
UPDATE billing_refund_outbox SET attempts = attempts + 1, not_before = @not_before WHERE provider = @provider AND paddle_transaction_id = @paddle_transaction_id;

-- name: InsertDodoCheckout :exec
-- Before Dodo hears of it: its payment must always find the checkout.
INSERT INTO billing_dodo_checkout (id, user_id, product, amount_minor, created_at) VALUES (@id, @user_id, @product, @amount_minor, @created_at);

-- name: SetDodoSession :exec
UPDATE billing_dodo_checkout SET session_id = @session_id WHERE id = @id;

-- name: FindDodoCheckout :one
-- By our own id, which comes back with the payment, else by Dodo's session.
SELECT * FROM billing_dodo_checkout WHERE id = @id OR session_id = sqlc.narg(session_id) ORDER BY id = @id DESC LIMIT 1;

-- name: PaidDodoCheckout :execrows
-- The first payment of a checkout is its payment; again with the same one is no change.
UPDATE billing_dodo_checkout SET payment_id = @payment_id WHERE id = @id AND (payment_id IS NULL OR payment_id = @payment_id);

-- name: NameDodoGuest :exec
-- From here on the payment's id names what its checkout's id named.
UPDATE billing_guest_purchase SET paddle_transaction_id = @payment_id::text WHERE provider = 'dodo' AND paddle_transaction_id = @checkout_id::text;

-- name: NameDodoLifetime :exec
UPDATE billing_lifetime_checkout SET paddle_transaction_id = @payment_id::text WHERE provider = 'dodo' AND paddle_transaction_id = @checkout_id::text;

-- name: DeleteDodoCheckout :exec
DELETE FROM billing_dodo_checkout WHERE id = $1;

-- name: DeleteOpenGuest :exec
DELETE FROM billing_guest_purchase WHERE provider = @provider AND paddle_transaction_id = @paddle_transaction_id AND status = 'open';

-- name: DeleteLifetimeCheckout :exec
DELETE FROM billing_lifetime_checkout WHERE provider = @provider AND paddle_transaction_id = @paddle_transaction_id;

-- name: PurchaseProviders :many
-- The tills an account has paid at, the latest first: where its receipts are.
SELECT provider, (array_agg(paddle_transaction_id ORDER BY created_at DESC))[1]::text AS latest FROM billing_purchase WHERE user_id = $1
GROUP BY provider ORDER BY max(created_at) DESC;
