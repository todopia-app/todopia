-- name: UpsertPushSubscription :exec
INSERT INTO push_subscription (id, user_id, session_hash, kind, endpoint, p256dh, auth, user_agent, created_at, last_seen_at)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9)
ON CONFLICT (endpoint) DO UPDATE SET
    user_id = EXCLUDED.user_id,
    session_hash = EXCLUDED.session_hash,
    kind = EXCLUDED.kind,
    p256dh = EXCLUDED.p256dh,
    auth = EXCLUDED.auth,
    user_agent = EXCLUDED.user_agent,
    last_seen_at = EXCLUDED.last_seen_at;

-- name: EvictPushSubscriptions :exec
-- The user's rows beyond the $2 most recently seen.
DELETE FROM push_subscription
WHERE id IN (
    SELECT s.id FROM push_subscription s
    WHERE s.user_id = $1
    ORDER BY s.last_seen_at DESC, s.id DESC
    OFFSET $2
);

-- name: DeletePushSubscriptionByEndpoint :exec
DELETE FROM push_subscription WHERE user_id = $1 AND endpoint = $2;

-- name: DeletePushSubscription :exec
DELETE FROM push_subscription WHERE id = $1;

-- name: PushSubscriptionsForWorkspace :many
SELECT ps.id, ps.user_id, ps.kind, ps.endpoint, ps.p256dh, ps.auth
FROM push_subscription ps
JOIN member m ON m.user_id = ps.user_id
JOIN session se ON se.token_hash = ps.session_hash AND se.expires_at > now()
WHERE m.workspace_id = $1
ORDER BY ps.id;
