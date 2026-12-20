-- name: CreateUser :one
INSERT INTO app_user (id, email) VALUES ($1, $2)
RETURNING *;

-- name: GetUserByEmail :one
SELECT * FROM app_user WHERE email = $1;

-- name: CreateSession :one
INSERT INTO session (token_hash, user_id, expires_at) VALUES ($1, $2, $3)
RETURNING *;

-- name: GetSession :one
SELECT * FROM session WHERE token_hash = $1;

-- name: TouchSession :exec
UPDATE session SET last_seen_at = $2, expires_at = $3 WHERE token_hash = $1;

-- name: DeleteSession :exec
DELETE FROM session WHERE token_hash = $1;

-- name: DeleteExpiredSessions :execrows
DELETE FROM session WHERE expires_at < now();

-- name: DeleteUserSessionsExcept :exec
DELETE FROM session WHERE user_id = $1 AND token_hash <> $2;

-- name: SessionExists :one
SELECT EXISTS (SELECT 1 FROM session WHERE token_hash = $1 AND expires_at > $2);

-- name: ShareSession :exec
-- The dev account's shared session (ADR 0087): one fixed token, created, renewed or given to its user again.
INSERT INTO session (token_hash, user_id, last_seen_at, expires_at) VALUES ($1, $2, $3, $4)
ON CONFLICT (token_hash) DO UPDATE SET user_id = EXCLUDED.user_id, last_seen_at = EXCLUDED.last_seen_at, expires_at = EXCLUDED.expires_at;
