//go:build integration

package db_test

import (
	"context"
	"testing"

	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"

	"todopia/server/internal/platform/db/dbtest"
	"todopia/server/internal/platform/db/q"
)

func pgUUID(s string) pgtype.UUID {
	var u pgtype.UUID
	if err := u.Scan(s); err != nil {
		panic(err)
	}
	return u
}

func TestIdentityChecks(t *testing.T) {
	pool := dbtest.Pool(t)
	ctx := context.Background()
	seedWorkspace(t, pool)

	_, err := pool.Exec(ctx, `INSERT INTO oauth_identity (provider, subject, user_id, email) VALUES ('facebook', 's', $1, 'u@x.io')`, uid)
	wantCode(t, err, checkViolation)
	if _, err := pool.Exec(ctx, `INSERT INTO oauth_identity (provider, subject, user_id, email) VALUES ('github', 's', $1, 'u@x.io')`, uid); err != nil {
		t.Fatal(err)
	}
	_, err = pool.Exec(ctx, `INSERT INTO oauth_identity (provider, subject, user_id, email) VALUES ('github', 's', $1, 'u@x.io')`, uid)
	wantCode(t, err, uniqueViolation)

	_, err = pool.Exec(ctx, `INSERT INTO email_token (email, purpose, code_hash, salt, sent_at, expires_at) VALUES ('a@x.io', 'login', '\x00', '\x00', now(), now())`)
	wantCode(t, err, checkViolation)
}

func TestIdentityQueries(t *testing.T) {
	pool := dbtest.Pool(t)
	ctx := context.Background()
	qs := q.New(pool)
	id := pgUUID(uid)

	u, err := qs.CreateUserWithPassword(ctx, q.CreateUserWithPasswordParams{Site: "todopia",
		ID: id, Email: "U@x.io", PasswordHash: pgtype.Text{String: "h1", Valid: true},
	})
	if err != nil || u.PasswordHash.String != "h1" {
		t.Fatalf("CreateUserWithPassword: %+v %v", u, err)
	}
	if err := qs.SetUserPassword(ctx, q.SetUserPasswordParams{ID: id, PasswordHash: pgtype.Text{String: "h2", Valid: true}}); err != nil {
		t.Fatal(err)
	}
	if got, err := qs.GetUserByID(ctx, id); err != nil || got.PasswordHash.String != "h2" {
		t.Fatalf("GetUserByID: %+v %v", got, err)
	}

	for _, p := range []string{"google", "github"} {
		if _, err := qs.CreateIdentity(ctx, q.CreateIdentityParams{Provider: p, Subject: "sub-" + p, UserID: id, Email: "u@x.io"}); err != nil {
			t.Fatal(err)
		}
	}
	if ps, err := qs.ListIdentityProviders(ctx, id); err != nil || len(ps) != 2 || ps[0] != "github" || ps[1] != "google" {
		t.Fatalf("ListIdentityProviders = %v %v", ps, err)
	}
	if n, err := qs.CountIdentities(ctx, id); err != nil || n != 2 {
		t.Fatalf("CountIdentities = %d %v", n, err)
	}
	if got, err := qs.GetIdentity(ctx, q.GetIdentityParams{Provider: "google", Subject: "sub-google"}); err != nil || got.UserID != id {
		t.Fatalf("GetIdentity = %+v %v", got, err)
	}
	if n, err := qs.DeleteIdentity(ctx, q.DeleteIdentityParams{UserID: id, Provider: "google"}); err != nil || n != 1 {
		t.Fatalf("DeleteIdentity = %d %v", n, err)
	}
	if n, err := qs.DeleteIdentity(ctx, q.DeleteIdentityParams{UserID: id, Provider: "google"}); err != nil || n != 0 {
		t.Fatalf("second DeleteIdentity = %d %v, want 0 rows", n, err)
	}
}

func TestGetPersonalWorkspaceForUser(t *testing.T) {
	pool := dbtest.Pool(t)
	ctx := context.Background()
	seedWorkspace(t, pool)
	if _, err := pool.Exec(ctx, `INSERT INTO member (workspace_id, user_id, role) VALUES ($1, $2, 'owner')`, wid, uid); err != nil {
		t.Fatal(err)
	}
	w, err := q.New(pool).GetPersonalWorkspaceForUser(ctx, pgUUID(uid))
	if err != nil || w.ID != pgUUID(wid) {
		t.Fatalf("GetPersonalWorkspaceForUser = %+v %v", w, err)
	}
}

func TestExpiredEmailTokensPruned(t *testing.T) {
	pool := dbtest.Pool(t)
	ctx := context.Background()
	if _, err := pool.Exec(ctx, `
INSERT INTO email_token (email, purpose, code_hash, salt, sent_at, expires_at) VALUES
 ('old@x.io', 'signup', '\x00', '\x00', now() - interval '2 hours', now() - interval '1 hour'),
 ('new@x.io', 'signup', '\x00', '\x00', now(), now() + interval '15 minutes')`); err != nil {
		t.Fatal(err)
	}
	n, err := q.New(pool).DeleteExpiredEmailTokens(ctx)
	if err != nil || n != 1 {
		t.Fatalf("DeleteExpiredEmailTokens = %d %v, want 1", n, err)
	}
}

const (
	uid2 = "00000000-0000-0000-0000-000000000011"
	wid2 = "00000000-0000-0000-0000-000000000012"
)

// seedFullAccount gives a user a workspace holding one row of every table that references it.
func seedFullAccount(t *testing.T, pool *pgxpool.Pool, user, ws, email string) {
	t.Helper()
	ctx := context.Background()
	lid, tid := "00000000-0000-0000-0000-0000000000"+user[len(user)-2:], "00000000-0000-0000-0000-0000000001"+user[len(user)-2:]
	for _, stmt := range []struct {
		sql  string
		args []any
	}{
		{`INSERT INTO app_user (id, email) VALUES ($1, $2)`, []any{user, email}},
		{`INSERT INTO workspace (id, name, kind, owner_id) VALUES ($1, 'w', 'personal', $2)`, []any{ws, user}},
		{`INSERT INTO member (workspace_id, user_id, role) VALUES ($1, $2, 'owner')`, []any{ws, user}},
		{`INSERT INTO list (id, workspace_id, name, sort_key, kind) VALUES ($1, $2, 'inbox', 'a', 'inbox')`, []any{lid, ws}},
		{`INSERT INTO task (id, workspace_id, list_id, title, sort_key) VALUES ($1, $2, $3, 't', 'a')`, []any{tid, ws, lid}},
		{`INSERT INTO changes (workspace_id, sync_id, entity, entity_id, op) VALUES ($1, 1, 1, $2, 1)`, []any{ws, tid}},
		{`INSERT INTO applied_mutation (workspace_id, client_mut_id, sync_id) VALUES ($1, gen_random_uuid(), 1)`, []any{ws}},
		{`INSERT INTO oauth_identity (provider, subject, user_id, email) VALUES ('github', $1, $2, $3)`, []any{"sub-" + user, user, email}},
		{`INSERT INTO session (token_hash, user_id, expires_at) VALUES (sha256($1::bytea), $2, now() + interval '1 day')`, []any{[]byte(user), user}},
	} {
		if _, err := pool.Exec(ctx, stmt.sql, stmt.args...); err != nil {
			t.Fatalf("seed %q: %v", stmt.sql, err)
		}
	}
}

// The account-deletion query set, run in spec 2.6 order, removes the whole account and
// nothing of another user.
func TestAccountDeletionQuerySet(t *testing.T) {
	pool := dbtest.Pool(t)
	ctx := context.Background()
	seedFullAccount(t, pool, uid, wid, "u@x.io")
	seedFullAccount(t, pool, uid2, wid2, "v@x.io")

	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	qs := q.New(tx)
	owned, err := qs.LockOwnedWorkspaces(ctx, pgUUID(uid))
	if err != nil || len(owned) != 1 || owned[0] != pgUUID(wid) {
		t.Fatalf("LockOwnedWorkspaces = %v %v", owned, err)
	}
	for _, w := range owned {
		for name, del := range map[string]func(context.Context, pgtype.UUID) error{
			"changes": qs.DeleteWorkspaceChanges, "applied_mutation": qs.DeleteWorkspaceAppliedMutations,
		} {
			if err := del(ctx, w); err != nil {
				t.Fatalf("delete %s: %v", name, err)
			}
		}
		// task before list (task.list_id), list before workspace, member before workspace.
		for step, del := range []func(context.Context, pgtype.UUID) error{
			qs.DeleteWorkspaceTasks, qs.DeleteWorkspaceLists, qs.DeleteWorkspaceMembers, qs.DeleteWorkspace,
		} {
			if err := del(ctx, w); err != nil {
				t.Fatalf("delete step %d: %v", step, err)
			}
		}
	}
	if err := qs.DeleteUserIdentities(ctx, pgUUID(uid)); err != nil {
		t.Fatal(err)
	}
	if err := qs.DeleteEmailTokensByEmail(ctx, "u@x.io"); err != nil {
		t.Fatal(err)
	}
	if err := qs.DeleteUserSessions(ctx, pgUUID(uid)); err != nil {
		t.Fatal(err)
	}
	if err := qs.DeleteUser(ctx, pgUUID(uid)); err != nil {
		t.Fatal(err)
	}
	if err := tx.Commit(ctx); err != nil {
		t.Fatal(err)
	}

	count := func(table, col, id string) int {
		var n int
		if err := pool.QueryRow(ctx, "SELECT count(*) FROM "+table+" WHERE "+col+" = $1", id).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
	for _, c := range []struct{ table, col string }{
		{"app_user", "id"}, {"workspace", "id"}, {"member", "workspace_id"}, {"list", "workspace_id"},
		{"task", "workspace_id"}, {"changes", "workspace_id"}, {"applied_mutation", "workspace_id"},
		{"oauth_identity", "user_id"}, {"session", "user_id"},
	} {
		id := uid
		if c.col == "workspace_id" || c.table == "workspace" {
			id = wid
		}
		if n := count(c.table, c.col, id); n != 0 {
			t.Errorf("%s still has %d rows for the deleted account", c.table, n)
		}
		id2 := uid2
		if c.col == "workspace_id" || c.table == "workspace" {
			id2 = wid2
		}
		if n := count(c.table, c.col, id2); n != 1 {
			t.Errorf("%s has %d rows for the other account, want 1", c.table, n)
		}
	}
}
