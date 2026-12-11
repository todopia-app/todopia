-- name: GetServerSecret :one
SELECT value FROM server_secret WHERE name = $1;

-- name: InsertServerSecret :exec
INSERT INTO server_secret (name, value) VALUES ($1, $2) ON CONFLICT (name) DO NOTHING;
