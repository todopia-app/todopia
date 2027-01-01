-- External calendars (spec 2026-11-27, ADR 0045). The synced rows are read and written by
-- sync/entity's codecs; the side tables by the calendars block.

-- name: GetCalendarAccount :one
SELECT * FROM calendar_account WHERE id = $1;

-- name: InsertCalendarAccount :exec
INSERT INTO calendar_account (id, workspace_id, user_id, provider, email, display_name, state, last_synced_at, created_at, updated_at)
VALUES (@id, @workspace_id, @user_id, @provider, @email, @display_name, @state, @last_synced_at, @created_at, @updated_at);

-- name: UpdateCalendarAccount :exec
UPDATE calendar_account SET email = @email, display_name = @display_name, state = @state,
    last_synced_at = @last_synced_at, updated_at = @updated_at
WHERE id = @id;

-- name: DeleteCalendarAccount :exec
DELETE FROM calendar_account WHERE id = $1;

-- name: CalendarAccountHasCalendars :one
SELECT EXISTS (SELECT 1 FROM external_calendar WHERE account_id = $1);

-- name: CalendarAccountsForBootstrap :many
SELECT * FROM calendar_account WHERE workspace_id = $1 ORDER BY created_at, id;

-- name: GetExternalCalendar :one
SELECT * FROM external_calendar WHERE id = $1;

-- name: InsertExternalCalendar :exec
INSERT INTO external_calendar (id, workspace_id, account_id, name, color, hidden, is_primary, access, load_state, sort_key,
    created_at, updated_at, hidden_since, color_set_by_user)
VALUES (@id, @workspace_id, @account_id, @name, @color, @hidden, @is_primary, @access, @load_state, @sort_key,
    @created_at, @updated_at, @hidden_since, @color_set_by_user);

-- name: UpdateExternalCalendar :exec
UPDATE external_calendar SET name = @name, color = @color, hidden = @hidden, is_primary = @is_primary, access = @access,
    load_state = @load_state, sort_key = @sort_key, updated_at = @updated_at, hidden_since = @hidden_since,
    color_set_by_user = @color_set_by_user
WHERE id = @id;

-- name: DeleteExternalCalendar :exec
DELETE FROM external_calendar WHERE id = $1;

-- name: ExternalCalendarHasEvents :one
SELECT EXISTS (SELECT 1 FROM external_event WHERE calendar_id = $1);

-- name: ExternalCalendarsForBootstrap :many
SELECT * FROM external_calendar WHERE workspace_id = $1 ORDER BY account_id, sort_key, id;

-- name: GetExternalEvent :one
SELECT * FROM external_event WHERE id = $1;

-- name: InsertExternalEvent :exec
INSERT INTO external_event (id, workspace_id, calendar_id, title, schedule_kind, start_date, end_date, start_at, end_at, tz,
    location, description, conference_url, html_link, response, busy_only, kind, color, recurring, created_at, updated_at)
VALUES (@id, @workspace_id, @calendar_id, @title, @schedule_kind, @start_date, @end_date, @start_at, @end_at, @tz,
    @location, @description, @conference_url, @html_link, @response, @busy_only, @kind, @color, @recurring, @created_at, @updated_at);

-- name: UpdateExternalEvent :exec
UPDATE external_event SET title = @title, schedule_kind = @schedule_kind, start_date = @start_date, end_date = @end_date,
    start_at = @start_at, end_at = @end_at, tz = @tz, location = @location, description = @description,
    conference_url = @conference_url, html_link = @html_link, response = @response, busy_only = @busy_only, kind = @kind,
    color = @color, recurring = @recurring, updated_at = @updated_at
WHERE id = @id;

-- name: DeleteExternalEvent :exec
DELETE FROM external_event WHERE id = $1;

-- name: ExternalEventsForBootstrap :many
SELECT * FROM external_event WHERE workspace_id = $1 ORDER BY calendar_id, id;

-- name: InsertExternalCalendarSource :exec
INSERT INTO external_calendar_source (calendar_id, account_id, provider_id, tz)
VALUES (@calendar_id, @account_id, @provider_id, @tz);

-- name: InsertCalendarConnect :exec
INSERT INTO calendar_connect (state, user_id, workspace_id, verifier, expires_at)
VALUES (@state, @user_id, @workspace_id, @verifier, @expires_at);

-- name: TakeCalendarConnect :one
-- Single use: the row goes whether or not it is still valid.
DELETE FROM calendar_connect WHERE state = $1 RETURNING *;

-- name: PruneCalendarConnect :execrows
DELETE FROM calendar_connect WHERE expires_at < $1;

-- name: CountUserCalendarAccounts :one
-- The accounts a person signed in to; links have a limit of their own.
SELECT count(*) FROM calendar_account WHERE user_id = $1 AND provider <> 'link';

-- name: CountUserCalendarLinks :one
SELECT count(*) FROM calendar_account WHERE user_id = $1 AND provider = 'link';

-- name: CalendarAccountBySubject :one
SELECT s.account_id, a.workspace_id FROM calendar_account_secret s JOIN calendar_account a ON a.id = s.account_id
WHERE s.user_id = @user_id AND s.provider = @provider AND s.subject = @subject;

-- name: InsertCalendarAccountSecret :exec
INSERT INTO calendar_account_secret (account_id, user_id, provider, subject, refresh_token, token_key_id, scopes)
VALUES (@account_id, @user_id, @provider, @subject, @refresh_token, @token_key_id, @scopes);

-- name: UpdateCalendarAccountToken :exec
UPDATE calendar_account_secret SET refresh_token = @refresh_token, token_key_id = @token_key_id, scopes = @scopes
WHERE account_id = @account_id;

-- name: UpdateCalendarAccountSubject :exec
-- A link replaced by another: the account is the new address's from now on.
UPDATE calendar_account_secret SET subject = @subject, refresh_token = @refresh_token, token_key_id = @token_key_id
WHERE account_id = @account_id;

-- name: GetCalendarAccountSecret :one
SELECT * FROM calendar_account_secret WHERE account_id = $1;

-- name: UpsertCalendarJob :exec
-- A job made due: an existing one keeps the earlier due time and starts its attempts over; one
-- under a claim is marked again, so its finish runs it once more instead of its next due time.
INSERT INTO calendar_job (target_id, kind, workspace_id, account_id, due_at)
VALUES (@target_id, @kind, @workspace_id, @account_id, @due_at)
ON CONFLICT (target_id, kind) DO UPDATE SET due_at = LEAST(calendar_job.due_at, EXCLUDED.due_at), attempts = 0,
    again = calendar_job.again OR (calendar_job.claimed_until IS NOT NULL AND EXCLUDED.due_at <= now());

-- name: DeleteCalendarJobsOfAccount :exec
DELETE FROM calendar_job WHERE account_id = $1;

-- name: CalendarIDsOfAccount :many
SELECT id FROM external_calendar WHERE account_id = $1 ORDER BY id;

-- name: ExternalEventIDsOfCalendars :many
SELECT id FROM external_event WHERE calendar_id = ANY(@calendar_ids::uuid[]) ORDER BY id;

-- name: EnqueueCalendarRevocation :exec
INSERT INTO calendar_revocation (account_id, provider, refresh_token, token_key_id)
VALUES (@account_id, @provider, @refresh_token, @token_key_id);

-- name: ExternalCalendarsOfAccount :many
SELECT * FROM external_calendar WHERE account_id = $1 ORDER BY sort_key, id;

-- name: GetExternalCalendarSource :one
SELECT * FROM external_calendar_source WHERE calendar_id = $1;

-- name: SetExternalCalendarSourceZone :exec
UPDATE external_calendar_source SET tz = @tz WHERE calendar_id = @calendar_id;

-- name: SetExternalCalendarSyncToken :exec
UPDATE external_calendar_source SET events_sync_token = @events_sync_token WHERE calendar_id = @calendar_id;

-- name: UpsertSourceEvents :exec
-- A fetch's events of one calendar, by provider id (parallel arrays; unnest in one select list).
INSERT INTO calendar_source_event (calendar_id, provider_id, recurring_id, original_start, status, data, item, updated_at)
SELECT @calendar_id::uuid, unnest(@provider_ids::text[]), unnest(@recurring_ids::text[]), unnest(@original_starts::text[]),
    unnest(@statuses::text[]), unnest(@datas::jsonb[]), unnest(@items::text[]), @updated_at::timestamptz
ON CONFLICT (calendar_id, provider_id) DO UPDATE SET recurring_id = EXCLUDED.recurring_id,
    original_start = EXCLUDED.original_start, status = EXCLUDED.status, data = EXCLUDED.data, item = EXCLUDED.item,
    updated_at = EXCLUDED.updated_at;

-- name: DeleteSourceEvents :exec
-- Events gone at the provider, and the exceptions of series gone with them.
DELETE FROM calendar_source_event
WHERE calendar_id = @calendar_id AND (provider_id = ANY(@provider_ids::text[]) OR recurring_id = ANY(@provider_ids::text[]));

-- name: DeleteSourceItems :exec
-- The events of the provider's items that changed or are gone (CalDAV keeps a series with its exceptions in one).
DELETE FROM calendar_source_event WHERE calendar_id = @calendar_id AND item = ANY(@items::text[]);

-- name: DeleteAllSourceEvents :exec
DELETE FROM calendar_source_event WHERE calendar_id = $1;

-- name: SourceEventsOfCalendar :many
SELECT data FROM calendar_source_event WHERE calendar_id = $1 ORDER BY provider_id;

-- name: ExternalEventsOfCalendar :many
SELECT * FROM external_event WHERE calendar_id = $1;

-- name: SetCalendarAccountAttempt :exec
UPDATE calendar_account_secret SET last_attempt_at = @at WHERE account_id = @account_id;

-- The calendars loop (spec §6.4): jobs claimed under a lease, as the reminder queue's rows are.

-- name: ListenCalendarJobs :exec
LISTEN tp_calendar_jobs;

-- name: ClaimCalendarJobs :many
-- A workspace without the full version (its entitlement's access_until or full_until at or before @now, billing spec §5.3,
-- ADR 0110) has its jobs left due and unclaimed: they run at the first pass after payment.
WITH picked AS MATERIALIZED (
    SELECT c.target_id, c.kind FROM calendar_job c
    WHERE c.due_at <= @now::timestamptz AND (c.claimed_until IS NULL OR c.claimed_until < @now::timestamptz)
      AND NOT EXISTS (SELECT 1 FROM entitlement e WHERE e.workspace_id = c.workspace_id
                      AND (e.access_until <= @now::timestamptz OR e.full_until <= @now::timestamptz))
    ORDER BY c.due_at
    LIMIT @batch::int
    FOR UPDATE SKIP LOCKED
)
UPDATE calendar_job j
SET claimed_until = @claimed_until::timestamptz, lease_token = @lease_token::uuid, again = false
FROM picked WHERE j.target_id = picked.target_id AND j.kind = picked.kind
RETURNING j.*;

-- name: FinishCalendarJob :execrows
-- Guarded by the claim; a job made due during the run (again) is due at once.
UPDATE calendar_job
SET due_at = CASE WHEN again THEN @now::timestamptz ELSE @next_due::timestamptz END,
    attempts = @attempts::int, claimed_until = NULL, lease_token = NULL, again = false
WHERE target_id = @target_id::uuid AND kind = @kind::text AND lease_token = @lease_token::uuid;

-- name: DeleteCalendarJob :exec
DELETE FROM calendar_job WHERE target_id = @target_id AND kind = @kind;

-- name: NextCalendarJobWake :one
-- The jobs of a workspace without the full version at @now are left out of both halves, as ClaimCalendarJobs leaves them: a
-- due job, or a lease left behind (a finish that failed) and run out, that the loop never claims would wake it at
-- once forever. A payment wakes it by MaxSleep at the latest.
SELECT LEAST(
    (SELECT min(c.due_at) FROM calendar_job c WHERE c.claimed_until IS NULL
        AND NOT EXISTS (SELECT 1 FROM entitlement e WHERE e.workspace_id = c.workspace_id
                        AND (e.access_until <= @now::timestamptz OR e.full_until <= @now::timestamptz))),
    (SELECT min(c.claimed_until) FROM calendar_job c WHERE c.claimed_until IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM entitlement e WHERE e.workspace_id = c.workspace_id
                        AND (e.access_until <= @now::timestamptz OR e.full_until <= @now::timestamptz))))::timestamptz;

-- name: MakeCalendarJobsDue :execrows
-- An account's list and events jobs due now (a device came back after a while).
UPDATE calendar_job SET due_at = LEAST(due_at, @now::timestamptz), again = again OR claimed_until IS NOT NULL
WHERE account_id = @account_id::uuid AND kind IN ('list', 'events');

-- name: StaleCalendarAccounts :many
SELECT id FROM calendar_account
WHERE workspace_id = @workspace_id AND user_id = @user_id AND state <> 'reconnect'
    AND (last_synced_at IS NULL OR last_synced_at < @before);

-- name: CalendarChannelAccount :one
SELECT a.id AS account_id, a.workspace_id, s.channel_token FROM calendar_account_secret s
JOIN calendar_account a ON a.id = s.account_id WHERE s.channel_id = $1;

-- name: CalendarChannelCalendar :one
SELECT c.id AS calendar_id, c.account_id, c.workspace_id, s.channel_token FROM external_calendar_source s
JOIN external_calendar c ON c.id = s.calendar_id WHERE s.channel_id = $1;

-- name: SetAccountChannel :exec
UPDATE calendar_account_secret SET channel_id = @channel_id, channel_resource = @channel_resource,
    channel_token = @channel_token, channel_expires_at = @channel_expires_at
WHERE account_id = @account_id;

-- name: SetCalendarChannel :exec
UPDATE external_calendar_source SET channel_id = @channel_id, channel_resource = @channel_resource,
    channel_token = @channel_token, channel_expires_at = @channel_expires_at
WHERE calendar_id = @calendar_id;

-- name: ClearCalendarSource :exec
-- A calendar that stops syncing: no channel, no sync token (a later show fetches everything).
UPDATE external_calendar_source SET events_sync_token = NULL, channel_id = NULL, channel_resource = NULL,
    channel_token = NULL, channel_expires_at = NULL
WHERE calendar_id = $1;

-- name: CalendarsHiddenBefore :many
SELECT id, workspace_id, account_id FROM external_calendar
WHERE hidden_since < $1 AND load_state <> 'off' ORDER BY id;

-- name: AccountsToMarkUnreachable :many
-- Ok accounts with an attempt but no success for a while (the 6-hour rule).
SELECT a.id, a.workspace_id FROM calendar_account a JOIN calendar_account_secret s ON s.account_id = a.id
WHERE a.state = 'ok' AND COALESCE(a.last_synced_at, a.created_at) < @before
    AND s.last_attempt_at > COALESCE(a.last_synced_at, a.created_at);

-- name: StaleReconnectAccounts :many
-- Accounts without access for a while whose events are still on the devices (the 7-day rule).
SELECT a.id, a.workspace_id FROM calendar_account a
WHERE a.state = 'reconnect' AND COALESCE(a.last_synced_at, a.created_at) < @before
    AND EXISTS (SELECT 1 FROM external_event e JOIN external_calendar c ON c.id = e.calendar_id WHERE c.account_id = a.id);

-- name: ClaimCalendarRevocations :many
-- Due revocations, moved to @retry_at while this pass works on them.
WITH picked AS MATERIALIZED (
    SELECT d.id FROM calendar_revocation d WHERE d.not_before <= @now::timestamptz ORDER BY d.id LIMIT 50
    FOR UPDATE SKIP LOCKED
)
UPDATE calendar_revocation r SET not_before = @retry_at::timestamptz
FROM picked WHERE r.id = picked.id
RETURNING r.*;

-- name: DeleteCalendarRevocation :exec
DELETE FROM calendar_revocation WHERE id = $1;

-- name: RetryCalendarRevocation :exec
UPDATE calendar_revocation SET attempts = attempts + 1, not_before = @not_before WHERE id = @id;

-- name: MakeRollJobsDue :exec
UPDATE calendar_job SET due_at = LEAST(due_at, @now::timestamptz), again = again OR claimed_until IS NOT NULL
WHERE workspace_id = @workspace_id::uuid AND kind = 'roll';

-- name: NotifyCalendarJobsWake :exec
SELECT pg_notify('tp_calendar_jobs', '');

-- name: RedactExternalChanges :execrows
-- Purged external rows leave the change log too (spec §5.8, §8: a meeting's content is deleted on disconnect and on
-- the drops): their earlier changes lose their row. A device behind reads such a change as a removal, and the PURGE
-- after it settles the same state.
UPDATE changes SET row = NULL
WHERE workspace_id = @workspace_id AND entity = ANY(@entities::smallint[]) AND entity_id = ANY(@ids::uuid[]) AND row IS NOT NULL;
