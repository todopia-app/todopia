-- name: GetUserByID :one
SELECT * FROM app_user WHERE id = $1;

-- name: CreateUserWithPassword :one
INSERT INTO app_user (id, email, password_hash, signup_channel, signup_utm, signup_source, site) VALUES ($1, $2, $3, $4, $5, $6, $7)
RETURNING *;

-- name: SetUserPassword :exec
UPDATE app_user SET password_hash = $2 WHERE id = $1;

-- name: GetIdentity :one
SELECT * FROM oauth_identity WHERE provider = $1 AND subject = $2;

-- name: CreateIdentity :one
INSERT INTO oauth_identity (provider, subject, user_id, email) VALUES ($1, $2, $3, $4)
RETURNING *;

-- name: ListIdentityProviders :many
SELECT provider FROM oauth_identity WHERE user_id = $1 ORDER BY provider;

-- name: DeleteIdentity :execrows
DELETE FROM oauth_identity WHERE user_id = $1 AND provider = $2;

-- name: CountIdentities :one
SELECT count(*) FROM oauth_identity WHERE user_id = $1;

-- name: GetUserProviderIdentity :one
SELECT * FROM oauth_identity WHERE user_id = $1 AND provider = $2 LIMIT 1;

-- name: LockUser :one
SELECT * FROM app_user WHERE id = $1 FOR UPDATE;

-- name: UpsertEmailToken :exec
INSERT INTO email_token (email, purpose, code_hash, salt, attempts, sent_at, expires_at, pending_password_hash)
VALUES ($1, $2, $3, $4, 0, $5, $6, $7)
ON CONFLICT (email, purpose) DO UPDATE SET
    code_hash             = EXCLUDED.code_hash,
    salt                  = EXCLUDED.salt,
    attempts              = 0,
    sent_at               = EXCLUDED.sent_at,
    expires_at            = EXCLUDED.expires_at,
    pending_password_hash = EXCLUDED.pending_password_hash;

-- name: GetEmailTokenForUpdate :one
SELECT * FROM email_token WHERE email = $1 AND purpose = $2 FOR UPDATE;

-- name: IncEmailTokenAttempts :one
UPDATE email_token SET attempts = attempts + 1 WHERE email = $1 AND purpose = $2
RETURNING attempts;

-- name: DeleteEmailToken :exec
DELETE FROM email_token WHERE email = $1 AND purpose = $2;

-- name: ConsumeEmailToken :execrows
DELETE FROM email_token WHERE email = $1 AND purpose = $2 AND code_hash = $3;

-- name: DeleteEmailTokensByEmail :exec
DELETE FROM email_token WHERE email = $1;

-- name: DeleteExpiredEmailTokens :execrows
DELETE FROM email_token WHERE expires_at < now();

-- name: CreateAuthHandoff :exec
INSERT INTO auth_handoff (code_hash, user_id, challenge, expires_at) VALUES ($1, $2, $3, $4);

-- name: TakeAuthHandoff :one
-- Single use: the row is gone whether or not the caller then accepts it.
DELETE FROM auth_handoff WHERE code_hash = $1 RETURNING *;

-- name: DeleteUserAuthHandoffs :exec
DELETE FROM auth_handoff WHERE user_id = $1;

-- name: DeleteExpiredAuthHandoffs :execrows
DELETE FROM auth_handoff WHERE expires_at < now();

-- name: GetPersonalWorkspaceForUser :one
SELECT w.* FROM workspace w
JOIN member m ON m.workspace_id = w.id
WHERE m.user_id = $1 AND w.kind = 'personal'
ORDER BY w.created_at, w.id
LIMIT 1;

-- Account deletion (spec 2.6). Run in one transaction, in this order.

-- name: LockOwnedWorkspaces :many
SELECT id FROM workspace WHERE owner_id = $1 ORDER BY id FOR UPDATE;

-- name: DeleteWorkspaceChanges :exec
DELETE FROM changes WHERE workspace_id = $1;

-- name: DeleteWorkspaceAppliedMutations :exec
DELETE FROM applied_mutation WHERE workspace_id = $1;

-- name: DeleteWorkspaceTaskTags :exec
DELETE FROM task_tag WHERE workspace_id = $1;

-- name: DeleteWorkspaceAttachmentRefs :exec
DELETE FROM attachment_ref WHERE workspace_id = $1;

-- name: EnqueueWorkspaceBlobDeletion :exec
-- The workspace's object prefix ws/<ws>/ into the deletion outbox (M5d A10): at once and after
-- the late-PUT window. Account deletion has no injected clock; the transaction's now() is it.
INSERT INTO blob_deletion (prefix, not_before) VALUES (@prefix, now()), (@prefix, now() + interval '2 hours');

-- name: DeleteWorkspaceAttachments :exec
-- Before the tasks: attachment.task_id is ON DELETE RESTRICT (M5d A2).
DELETE FROM attachment WHERE workspace_id = $1;

-- name: DeleteWorkspaceExternalEvents :exec
-- External calendars (ADR 0045): events, then calendars, then accounts (RESTRICT between them); the
-- server-only rows (source events, jobs) go by cascade.
DELETE FROM external_event WHERE workspace_id = $1;

-- name: DeleteWorkspaceExternalCalendars :exec
DELETE FROM external_calendar WHERE workspace_id = $1;

-- name: DeleteWorkspaceCalendarAccounts :exec
DELETE FROM calendar_account WHERE workspace_id = $1;

-- name: DeleteWorkspaceTasks :exec
DELETE FROM task WHERE workspace_id = $1;

-- name: DeleteWorkspaceGoalCheckins :exec
-- Before the goals (goal_checkin.goal_id references goal); after the tasks, as the tags.
DELETE FROM goal_checkin WHERE workspace_id = $1;

-- name: DeleteWorkspaceGoals :exec
DELETE FROM goal WHERE workspace_id = $1;

-- name: DeleteWorkspaceLifeRecords :exec
DELETE FROM life_record WHERE workspace_id = $1;

-- name: DeleteWorkspaceLifePhotos :exec
-- Their objects go with the workspace's prefix (EnqueueWorkspaceBlobDeletion).
DELETE FROM life_photo WHERE workspace_id = $1;

-- name: DeleteWorkspaceTags :exec
DELETE FROM tag WHERE workspace_id = $1;

-- name: DeleteWorkspaceLists :exec
DELETE FROM list WHERE workspace_id = $1;

-- name: DeleteWorkspaceMembers :exec
DELETE FROM member WHERE workspace_id = $1;

-- name: DeleteWorkspace :exec
DELETE FROM workspace WHERE id = $1;

-- name: EnqueueUserCalendarRevocations :execrows
-- The user's Google calendar tokens into the revocation outbox (ADR 0045), before their accounts go. A calendar link
-- and an iCloud password cannot be revoked from here: they go with the account (ADR 0084).
INSERT INTO calendar_revocation (account_id, provider, refresh_token, token_key_id)
SELECT account_id, provider, refresh_token, token_key_id FROM calendar_account_secret WHERE user_id = $1 AND provider = 'google';

-- name: EnqueueUserSubscriptionCancels :execrows
-- The user's billed Paddle subscriptions into the cancel outbox (billing drains it after the commit: the account is
-- gone, so Paddle must stop charging it), before their rows go with the account.
INSERT INTO billing_cancel_outbox (paddle_subscription_id)
SELECT paddle_subscription_id FROM billing_subscription
WHERE user_id = $1 AND status IN ('active', 'trialing', 'past_due', 'paused')
ON CONFLICT (paddle_subscription_id) DO NOTHING;

-- name: NotifyCalendarJobs :exec
-- Wakes the calendars loop (delivered on commit).
SELECT pg_notify('tp_calendar_jobs', '');

-- name: DeleteUserIdentities :exec
DELETE FROM oauth_identity WHERE user_id = $1;

-- name: DeleteUserSessions :exec
DELETE FROM session WHERE user_id = $1;

-- name: DeleteUser :exec
DELETE FROM app_user WHERE id = $1;

-- name: SetStorageQuota :execrows
-- The per-user attachment quota override (worker storage-quota); NULL = TP_STORAGE_QUOTA_BYTES.
UPDATE app_user SET storage_quota_bytes = $2 WHERE id = $1;
