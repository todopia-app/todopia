-- Funnel analytics (growth/funnel, spec 2026-12-04-funnel-analytics-design.md).

-- name: FunnelAccount :one
-- The channel and UTM touch an account signed up with, and the site it was made on.
SELECT signup_channel, signup_utm, site FROM app_user WHERE id = $1;

-- name: ActivateOwner :one
-- Marks the owner of a workspace activated, once: no row when it already was (or the workspace is gone).
UPDATE app_user u SET activated_at = $2
FROM workspace w
WHERE w.id = $1 AND u.id = w.owner_id AND u.activated_at IS NULL
RETURNING u.id;

-- name: ActivateUser :one
-- Marks an account activated, once: no row when it already was.
UPDATE app_user SET activated_at = $2
WHERE id = $1 AND activated_at IS NULL
RETURNING id;

-- name: MarkAssistantConnected :one
-- Marks the account's first assistant connection, once: no row when it already was.
UPDATE app_user SET assistant_connected_at = $2
WHERE id = $1 AND assistant_connected_at IS NULL
RETURNING id;
