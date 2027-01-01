//go:build integration

package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/timestamppb"

	"todopia/server/internal/identity/session"
	"todopia/server/internal/platform/blob"
	"todopia/server/internal/platform/blob/blobtest"
	"todopia/server/internal/platform/db"
	"todopia/server/internal/platform/db/dbtest"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/sync/engine"
	"todopia/server/internal/sync/entity"
)

func TestMain(m *testing.M) {
	code := dbtest.Main(m)
	blobtest.Stop()
	os.Exit(code)
}

// newDB creates a throwaway database on the package's shared server and returns its URL (not yet migrated).
func newDB(t *testing.T) string {
	t.Helper()
	return dbtest.URL(t)
}

func TestMigrateSucceeds(t *testing.T) {
	ctx := context.Background()
	dbURL := newDB(t)
	env := map[string]string{"DATABASE_URL": dbURL}

	var stdout, stderr bytes.Buffer
	code := run(ctx, []string{"migrate"}, func(k string) string { return env[k] }, &stdout, &stderr)
	if code != 0 {
		t.Fatalf("exit code = %d, stderr = %q", code, stderr.String())
	}
	if !strings.Contains(stdout.String(), "migrations applied") {
		t.Fatalf("stdout = %q", stdout.String())
	}

	conn, err := pgx.Connect(ctx, dbURL)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = conn.Close(ctx) }()
	var n int
	if err := conn.QueryRow(ctx, "SELECT count(*) FROM goose_db_version WHERE version_id = 1").Scan(&n); err != nil || n != 1 {
		t.Fatalf("goose version rows = %d, err = %v", n, err)
	}
}

func migratedEnv(t *testing.T) (context.Context, map[string]string) {
	t.Helper()
	return context.Background(), map[string]string{"DATABASE_URL": dbtest.MigratedURL(t)}
}

type devOut struct {
	UserID      string `json:"user_id"`
	WorkspaceID string `json:"workspace_id"`
	Session     string `json:"session"`
}

func runDev(t *testing.T, ctx context.Context, env map[string]string, email string) devOut {
	t.Helper()
	var out, errb bytes.Buffer
	code := run(ctx, []string{"dev-session", "--email", email}, func(k string) string { return env[k] }, &out, &errb)
	if code != 0 {
		t.Fatalf("dev-session: %d %q", code, errb.String())
	}
	if strings.Count(out.String(), "\n") != 1 {
		t.Fatalf("want exactly one line, got %q", out.String())
	}
	var d devOut
	if err := json.Unmarshal(out.Bytes(), &d); err != nil {
		t.Fatalf("parse %q: %v", out.String(), err)
	}
	return d
}

func TestDevSessionIdempotent(t *testing.T) {
	ctx, env := migratedEnv(t)
	a := runDev(t, ctx, env, "  Dev@Example.COM ")
	b := runDev(t, ctx, env, "dev@example.com")
	if a.UserID != b.UserID || a.WorkspaceID != b.WorkspaceID {
		t.Fatalf("not idempotent: %+v vs %+v", a, b)
	}
	if a.Session == b.Session || a.Session == "" {
		t.Fatalf("sessions should differ and be non-empty: %q %q", a.Session, b.Session)
	}
	pool, err := db.Open(ctx, env["DATABASE_URL"])
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	store := session.NewStore(pool, time.Now)
	for _, d := range []devOut{a, b} {
		uid, _, ok, err := store.Resolve(ctx, d.Session)
		if err != nil || !ok || uid.String() != a.UserID {
			t.Fatalf("resolve %q: uid=%v ok=%v err=%v", d.Session, uid, ok, err)
		}
	}
	var n int
	if err := pool.QueryRow(ctx, "SELECT count(*) FROM workspace").Scan(&n); err != nil || n != 1 {
		t.Fatalf("workspaces = %d, err = %v", n, err)
	}
}

func TestPrune(t *testing.T) {
	ctx, env := migratedEnv(t)
	d := runDev(t, ctx, env, "prune@example.com")
	pool, err := db.Open(ctx, env["DATABASE_URL"])
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := pool.Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	// The workspace already has three fresh changes (the Inbox, the settings row and dev-session's skip of the welcome
	// tour, sync_id 1 to 3).
	exec(`INSERT INTO changes (workspace_id, sync_id, entity, entity_id, op, created_at)
		VALUES ($1, 100, 1, gen_random_uuid(), 1, now() - interval '31 days'),
		       ($1, 101, 1, gen_random_uuid(), 1, now() - interval '29 days')`, d.WorkspaceID)
	exec(`INSERT INTO applied_mutation (workspace_id, client_mut_id, created_at)
		VALUES ($1, gen_random_uuid(), now() - interval '366 days'),
		       ($1, gen_random_uuid(), now() - interval '364 days'),
		       ($1, gen_random_uuid(), now() - interval '31 days'),
		       ($1, gen_random_uuid(), now() - interval '1 day')`, d.WorkspaceID)
	exec(`INSERT INTO session (token_hash, user_id, expires_at)
		VALUES ('\x01', $1, now() - interval '1 hour')`, d.UserID)
	exec(`INSERT INTO email_token (email, purpose, code_hash, salt, sent_at, expires_at)
		VALUES ('old@example.com', 'signup', '\x01', '\x01', now() - interval '1 hour', now() - interval '45 minutes'),
		       ('old@example.com', 'reset', '\x01', '\x01', now() - interval '20 minutes', now() - interval '5 minutes'),
		       ('fresh@example.com', 'signup', '\x01', '\x01', now(), now() + interval '15 minutes')`)
	exec(`INSERT INTO auth_handoff (code_hash, user_id, challenge, expires_at)
		VALUES ('\x01', $1, '\x00', now() - interval '1 second'),
		       ('\x02', $1, '\x00', now() - interval '1 hour'),
		       ('\x03', $1, '\x00', now() + interval '1 minute')`, d.UserID)
	exec(`INSERT INTO calendar_connect (state, user_id, workspace_id, verifier, expires_at)
		VALUES ('old', $1, $2, 'v', now() - interval '1 second'),
		       ('fresh', $1, $2, 'v', now() + interval '5 minutes')`, d.UserID, d.WorkspaceID)
	// The assistants' rows: one expired and one fresh request and code; an idle-expired grant (its expired access token
	// counts, its unexpired refresh token goes with it by cascade); a live grant whose expired access token goes while
	// its rotated and superseded refresh markers stay until their own expiry; clients: an old DCR one no grant uses
	// and an expired CIMD cache row go, a DCR one a grant uses, a fresh DCR one and a fresh CIMD row stay.
	exec(`INSERT INTO assistant_request (id, client_id, redirect_uri, state, resource, challenge, scopes, expires_at)
		VALUES ('00000000-0000-0000-0000-0000000000a1', 'c', 'https://x/cb', 's', 'r', '\x00', '{tasks:read}', now() - interval '1 second'),
		       ('00000000-0000-0000-0000-0000000000a2', 'c', 'https://x/cb', 's', 'r', '\x00', '{tasks:read}', now() + interval '5 minutes')`)
	exec(`INSERT INTO assistant_code (id, hash, user_id, workspace_id, client_id, client_name, hosted, scopes, redirect_uri, challenge, expires_at)
		VALUES (gen_random_uuid(), '\x11', $1, $2, 'c', 'C', true, '{tasks:read}', 'https://x/cb', '\x00', now() - interval '1 second'),
		       (gen_random_uuid(), '\x12', $1, $2, 'c', 'C', true, '{tasks:read}', 'https://x/cb', '\x00', now() + interval '1 minute')`, d.UserID, d.WorkspaceID)
	exec(`INSERT INTO assistant_grant (id, user_id, workspace_id, client_id, client_name, hosted, scopes, created_at, last_used_at, expires_at)
		VALUES ('00000000-0000-0000-0000-0000000000b1', $1, $2, 'tpcl_idle', 'Idle', false, '{tasks:read}', now() - interval '100 days', now() - interval '91 days', now() - interval '1 day'),
		       ('00000000-0000-0000-0000-0000000000b2', $1, $2, 'tpcl_used', 'Used', false, '{tasks:read}', now() - interval '40 days', now(), now() + interval '90 days')`, d.UserID, d.WorkspaceID)
	exec(`INSERT INTO assistant_token (id, hash, grant_id, kind, expires_at, rotated_at, superseded_at)
		VALUES (gen_random_uuid(), '\x21', '00000000-0000-0000-0000-0000000000b1', 1, now() - interval '2 days', NULL, NULL),
		       (gen_random_uuid(), '\x22', '00000000-0000-0000-0000-0000000000b1', 2, now() + interval '1 hour', NULL, NULL),
		       (gen_random_uuid(), '\x23', '00000000-0000-0000-0000-0000000000b2', 1, now() - interval '1 minute', NULL, NULL),
		       (gen_random_uuid(), '\x24', '00000000-0000-0000-0000-0000000000b2', 2, now() + interval '80 days', now() - interval '1 day', NULL),
		       (gen_random_uuid(), '\x25', '00000000-0000-0000-0000-0000000000b2', 2, now() + interval '80 days', NULL, now() - interval '1 day'),
		       (gen_random_uuid(), '\x26', '00000000-0000-0000-0000-0000000000b2', 2, now() + interval '90 days', NULL, NULL)`)
	exec(`INSERT INTO assistant_client (id, client_id, kind, name, redirect_uris, expires_at, created_at)
		VALUES (gen_random_uuid(), 'tpcl_old_unused', 2, 'A', '{http://127.0.0.1/cb}', NULL, now() - interval '31 days'),
		       (gen_random_uuid(), 'tpcl_used', 2, 'B', '{http://127.0.0.1/cb}', NULL, now() - interval '60 days'),
		       (gen_random_uuid(), 'tpcl_fresh', 2, 'C', '{http://127.0.0.1/cb}', NULL, now() - interval '29 days'),
		       (gen_random_uuid(), 'https://old.example/cimd', 1, 'D', '{https://old.example/cb}', now() - interval '1 second', now() - interval '60 days'),
		       (gen_random_uuid(), 'https://fresh.example/cimd', 1, 'E', '{https://fresh.example/cb}', now() + interval '1 hour', now() - interval '60 days')`)

	// The action log: one action past its 30 days goes, a fresh one stays.
	exec(`INSERT INTO assistant_action (id, user_id, workspace_id, client_id, client_name, tool, summary, titles, steps, created_at)
		VALUES ('00000000-0000-0000-0000-0000000000c1', $1, $2, 'c', 'C', 'add_tasks', '', '{}', '[]', now() - interval '31 days'),
		       ('00000000-0000-0000-0000-0000000000c2', $1, $2, 'c', 'C', 'add_tasks', '', '{}', '[]', now() - interval '29 days')`, d.UserID, d.WorkspaceID)

	var out, errb bytes.Buffer
	code := run(ctx, []string{"prune"}, func(k string) string { return env[k] }, &out, &errb)
	if code != 0 {
		t.Fatalf("prune: %d %q", code, errb.String())
	}
	if got, want := out.String(), "pruned changes=1 applied_mutations=1 sessions=1 email_tokens=2 auth_handoffs=2 calendar_connects=1 assistant_requests=1 assistant_codes=1 assistant_tokens=2 assistant_grants=1 assistant_clients=2 assistant_actions=1\n"; got != want {
		t.Fatalf("stdout = %q, want %q", got, want)
	}
	var n int
	if err := pool.QueryRow(ctx, "SELECT (SELECT count(*) FROM changes) * 100 + (SELECT count(*) FROM applied_mutation) * 10 + (SELECT count(*) FROM session)").Scan(&n); err != nil {
		t.Fatal(err)
	}
	if n != 4*100+3*10+1 { // fresh: inbox + settings + tour skip + 29d change; 364d, 31d and 1d mutations; dev session
		t.Fatalf("remaining encoded = %d", n)
	}
	var tokens []string
	rows, err := pool.Query(ctx, "SELECT email || '/' || purpose FROM email_token")
	if err != nil {
		t.Fatal(err)
	}
	for rows.Next() {
		var s string
		if err := rows.Scan(&s); err != nil {
			t.Fatal(err)
		}
		tokens = append(tokens, s)
	}
	if rows.Err() != nil || len(tokens) != 1 || tokens[0] != "fresh@example.com/signup" {
		t.Fatalf("email tokens left = %v (%v)", tokens, rows.Err())
	}
	var left []byte
	if err := pool.QueryRow(ctx, "SELECT string_agg(code_hash, '') FROM auth_handoff").Scan(&left); err != nil || string(left) != "\x03" {
		t.Fatalf("handoffs left = %x (%v), want the fresh one", left, err)
	}
	var connects string
	if err := pool.QueryRow(ctx, "SELECT string_agg(state, ',') FROM calendar_connect").Scan(&connects); err != nil || connects != "fresh" {
		t.Fatalf("calendar connects left = %q (%v), want the fresh one", connects, err)
	}
	for _, c := range []struct{ name, sql, want string }{
		{"requests", `SELECT string_agg(id::text, ',') FROM assistant_request`, "00000000-0000-0000-0000-0000000000a2"},
		{"codes", `SELECT string_agg(encode(hash, 'hex'), ',') FROM assistant_code`, "12"},
		{"grants", `SELECT string_agg(client_id, ',') FROM assistant_grant`, "tpcl_used"},
		{"tokens", `SELECT string_agg(encode(hash, 'hex'), ',' ORDER BY hash) FROM assistant_token`, "24,25,26"}, // the rotated and superseded markers stay
		{"actions", `SELECT string_agg(id::text, ',') FROM assistant_action`, "00000000-0000-0000-0000-0000000000c2"},
		{"clients", `SELECT string_agg(client_id, ',' ORDER BY client_id) FROM assistant_client`, "https://fresh.example/cimd,tpcl_fresh,tpcl_used"},
	} {
		var got string
		if err := pool.QueryRow(ctx, c.sql).Scan(&got); err != nil || got != c.want {
			t.Fatalf("assistant %s left = %q (%v), want %q", c.name, got, err, c.want)
		}
	}
}

// dev-calendar-seed writes a connected Google account with two shown calendars and this week's
// meetings into a dev user's workspace through the sync engine (change rows, so a running client
// gets them live); a second run is refused; prod refuses it.
func TestDevCalendarSeed(t *testing.T) {
	ctx, env := migratedEnv(t)
	d := runDev(t, ctx, env, "cal@example.com")
	pool, err := db.Open(ctx, env["DATABASE_URL"])
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	var before int
	if err := pool.QueryRow(ctx, "SELECT count(*) FROM changes WHERE workspace_id = $1", d.WorkspaceID).Scan(&before); err != nil {
		t.Fatal(err)
	}
	var out, errb bytes.Buffer
	if code := run(ctx, []string{"dev-calendar-seed", "--email", "cal@example.com"}, func(k string) string { return env[k] }, &out, &errb); code != 0 {
		t.Fatalf("dev-calendar-seed: %d %q", code, errb.String())
	}
	var res struct {
		Account   string `json:"account_id"`
		Calendars int    `json:"calendars"`
		Events    int    `json:"events"`
	}
	if err := json.Unmarshal(out.Bytes(), &res); err != nil || res.Calendars != 2 || res.Events == 0 {
		t.Fatalf("stdout = %q (%v)", out.String(), err)
	}

	type cal struct {
		name, color, load string
		hidden            bool
	}
	rows, err := pool.Query(ctx, `SELECT name, color, load_state, hidden FROM external_calendar WHERE workspace_id = $1 ORDER BY sort_key`, d.WorkspaceID)
	if err != nil {
		t.Fatal(err)
	}
	var cals []cal
	for rows.Next() {
		var c cal
		if err := rows.Scan(&c.name, &c.color, &c.load, &c.hidden); err != nil {
			t.Fatal(err)
		}
		cals = append(cals, c)
	}
	if rows.Err() != nil || len(cals) != 2 || cals[0] != (cal{"Meetings", "blue", "loaded", false}) || cals[1] != (cal{"Team OOO", "amber", "loaded", false}) {
		t.Fatalf("calendars = %+v (%v)", cals, rows.Err())
	}
	var events, allDay, timed, thisWeek, after int
	if err := pool.QueryRow(ctx, `SELECT count(*), count(*) FILTER (WHERE schedule_kind = 'all_day'), count(*) FILTER (WHERE schedule_kind = 'timed'),
		count(*) FILTER (WHERE coalesce(start_at, start_date::timestamptz) BETWEEN now() - interval '7 days' AND now() + interval '7 days')
		FROM external_event WHERE workspace_id = $1`, d.WorkspaceID).Scan(&events, &allDay, &timed, &thisWeek); err != nil {
		t.Fatal(err)
	}
	if events != res.Events || allDay == 0 || timed == 0 || thisWeek != events {
		t.Fatalf("events = %d (all-day %d, timed %d, within a week of today %d), stdout said %d", events, allDay, timed, thisWeek, res.Events)
	}
	if err := pool.QueryRow(ctx, "SELECT count(*) FROM changes WHERE workspace_id = $1", d.WorkspaceID).Scan(&after); err != nil {
		t.Fatal(err)
	}
	if after-before != 1+2+events {
		t.Fatalf("change rows written = %d, want %d", after-before, 1+2+events)
	}

	errb.Reset()
	if code := run(ctx, []string{"dev-calendar-seed", "--email", "cal@example.com"}, func(k string) string { return env[k] }, &out, &errb); code != 1 || !strings.Contains(errb.String(), "already") {
		t.Fatalf("a second seed: %d %q", code, errb.String())
	}
	errb.Reset()
	if code := run(ctx, []string{"dev-calendar-seed", "--email", "nobody@example.com"}, func(k string) string { return env[k] }, &out, &errb); code != 1 {
		t.Fatalf("an unknown user: %d %q", code, errb.String())
	}
	prod := prodEnv(t)
	prod["DATABASE_URL"] = env["DATABASE_URL"]
	errb.Reset()
	if code := run(ctx, []string{"dev-calendar-seed", "--email", "cal@example.com"}, func(k string) string { return prod[k] }, &out, &errb); code != 1 || !strings.Contains(errb.String(), "disabled") {
		t.Fatalf("prod: %d %q", code, errb.String())
	}
	if code := run(ctx, []string{"dev-calendar-seed"}, func(k string) string { return env[k] }, &out, &errb); code != 2 {
		t.Fatalf("no --email: %d", code)
	}
}

func TestDevSessionShowCompleted(t *testing.T) {
	ctx, env := migratedEnv(t)
	pool, err := db.Open(ctx, env["DATABASE_URL"])
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	hidden := func(d devOut) bool {
		t.Helper()
		var h bool
		if err := pool.QueryRow(ctx, "SELECT hide_completed FROM user_settings WHERE workspace_id = $1 AND user_id = $2", d.WorkspaceID, d.UserID).Scan(&h); err != nil {
			t.Fatal(err)
		}
		return h
	}
	changes := func(d devOut) int {
		t.Helper()
		var n int
		if err := pool.QueryRow(ctx, "SELECT count(*) FROM changes WHERE workspace_id = $1", d.WorkspaceID).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}

	plain := runDev(t, ctx, env, "plain@example.com")
	if !hidden(plain) {
		t.Fatal("without --show-completed a new user must keep the default hide_completed = true")
	}

	var out, errb bytes.Buffer
	if code := run(ctx, []string{"dev-session", "--email", "shown@example.com", "--show-completed"}, func(k string) string { return env[k] }, &out, &errb); code != 0 {
		t.Fatalf("dev-session --show-completed: %d %q", code, errb.String())
	}
	var shown devOut
	if err := json.Unmarshal(out.Bytes(), &shown); err != nil {
		t.Fatalf("parse %q: %v", out.String(), err)
	}
	if hidden(shown) {
		t.Fatal("--show-completed left hide_completed on")
	}
	if a, b := changes(plain), changes(shown); a != b {
		t.Fatalf("--show-completed wrote change rows: %d vs %d", b, a)
	}
	if !hidden(plain) {
		t.Fatal("--show-completed changed another user's settings")
	}

	// An existing user: the flag turns it off on the found workspace too, and a rerun without it keeps the row.
	again := runDev(t, ctx, env, "plain@example.com")
	if again.WorkspaceID != plain.WorkspaceID || !hidden(again) {
		t.Fatalf("rerun without the flag: %+v hidden=%v", again, hidden(again))
	}
	out.Reset()
	errb.Reset()
	if code := run(ctx, []string{"dev-session", "--email", "plain@example.com", "--show-completed"}, func(k string) string { return env[k] }, &out, &errb); code != 0 {
		t.Fatalf("dev-session --show-completed on an existing user: %d %q", code, errb.String())
	}
	if hidden(plain) {
		t.Fatal("--show-completed did not turn hide_completed off on an existing workspace")
	}
}

func TestDevAgeDone(t *testing.T) {
	ctx, env := migratedEnv(t)
	a := runDev(t, ctx, env, "age-a@example.com")
	b := runDev(t, ctx, env, "age-b@example.com")
	pool, err := db.Open(ctx, env["DATABASE_URL"])
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	var inboxA, inboxB string
	for ws, dst := range map[string]*string{a.WorkspaceID: &inboxA, b.WorkspaceID: &inboxB} {
		if err := pool.QueryRow(ctx, "SELECT id::text FROM list WHERE workspace_id = $1 AND kind = 'inbox'", ws).Scan(dst); err != nil {
			t.Fatal(err)
		}
	}
	insert := func(ws, list, status string, completed bool) string {
		t.Helper()
		var id string
		err := pool.QueryRow(ctx, `INSERT INTO task (id, workspace_id, list_id, title, status, sort_key, schedule_kind, completed_at, created_at, updated_at)
			VALUES (gen_random_uuid(), $1, $2, 't', $3, 'a1', 'none', CASE WHEN $4 THEN '2026-11-01T10:00:00Z'::timestamptz END, '2026-11-01T10:00:00Z', '2026-11-01T10:00:00Z')
			RETURNING id::text`, ws, list, status, completed).Scan(&id)
		if err != nil {
			t.Fatal(err)
		}
		return id
	}
	doneA := insert(a.WorkspaceID, inboxA, "done", true)
	todoA := insert(a.WorkspaceID, inboxA, "todo", false)
	backlogA := insert(a.WorkspaceID, inboxA, "backlog", false)
	doneB := insert(b.WorkspaceID, inboxB, "done", true)
	changesBefore := countRows(t, ctx, pool, "changes")

	var out, errb bytes.Buffer
	code := run(ctx, []string{"dev-age-done", "--workspace", a.WorkspaceID, "--days", "120"}, func(k string) string { return env[k] }, &out, &errb)
	if code != 0 {
		t.Fatalf("dev-age-done: %d %q", code, errb.String())
	}
	if got, want := out.String(), "aged 1 done tasks by 120 days\n"; got != want {
		t.Fatalf("stdout = %q, want %q", got, want)
	}
	completed := func(id string) (string, string) {
		t.Helper()
		var c *string
		var u string
		if err := pool.QueryRow(ctx, `SELECT to_char(completed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS'), to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS') FROM task WHERE id = $1`, id).Scan(&c, &u); err != nil {
			t.Fatal(err)
		}
		if c == nil {
			return "", u
		}
		return *c, u
	}
	if c, u := completed(doneA); c != "2026-07-04T10:00:00" || u != "2026-11-01T10:00:00" {
		t.Fatalf("done task: completed_at %s, updated_at %s", c, u)
	}
	for name, id := range map[string]string{"todo": todoA, "backlog": backlogA} {
		if c, _ := completed(id); c != "" {
			t.Fatalf("%s task got completed_at %s", name, c)
		}
	}
	if c, _ := completed(doneB); c != "2026-11-01T10:00:00" {
		t.Fatalf("another workspace's done task moved: %s", c)
	}
	if n := countRows(t, ctx, pool, "changes"); n != changesBefore {
		t.Fatalf("dev-age-done wrote change rows: %d -> %d", changesBefore, n)
	}
}

func countRows(t *testing.T, ctx context.Context, pool interface {
	QueryRow(context.Context, string, ...any) pgx.Row
}, table string) int {
	t.Helper()
	var n int
	if err := pool.QueryRow(ctx, "SELECT count(*) FROM "+table).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

// trash-purge is a production job: it runs with TP_ENV=prod, purges the trash batches older than
// 30 days and keeps the rest.
func TestTrashPurge(t *testing.T) {
	ctx, env := migratedEnv(t)
	d := runDev(t, ctx, env, "trash@example.com") // dev-session is refused in prod
	for k, v := range prodEnv(t) {
		if k != "DATABASE_URL" {
			env[k] = v
		}
	}
	pool, err := db.Open(ctx, env["DATABASE_URL"])
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := pool.Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	var inbox string
	if err := pool.QueryRow(ctx, "SELECT id::text FROM list WHERE workspace_id = $1 AND kind = 'inbox'", d.WorkspaceID).Scan(&inbox); err != nil {
		t.Fatal(err)
	}
	ins := `INSERT INTO task (id, workspace_id, list_id, title, status, sort_key, schedule_kind, created_at, updated_at, deleted_at, trash_batch_id)
		VALUES (gen_random_uuid(), $1, $2, 't', 'todo', 'a1', 'none', now() - interval '60 days', now() - interval '60 days', now() - make_interval(days => $3::int), gen_random_uuid())`
	exec(ins, d.WorkspaceID, inbox, 31)
	exec(ins, d.WorkspaceID, inbox, 45)
	exec(ins, d.WorkspaceID, inbox, 29)
	// A goal batch (ADR 0069) is purged by the same rule: one trashed 31 days ago goes, one trashed 29 days ago stays.
	goal := `INSERT INTO goal (id, workspace_id, title, color, start_value, start_date, target_value, sort_key, created_at, updated_at, deleted_at, trash_batch_id)
		VALUES (gen_random_uuid(), $1, 'g', 'blue', 0, '2026-01-01', 10, 'a1', now() - interval '60 days', now() - interval '60 days', now() - make_interval(days => $2::int), gen_random_uuid())`
	exec(goal, d.WorkspaceID, 31)
	exec(goal, d.WorkspaceID, 29)
	// Every task has a queue row (written here directly): the purged tasks' rows go with them. Outcome
	// only: the FK cascade removes them with or without the queue hook (a PURGE carries no post-image).
	exec(`INSERT INTO reminder_queue (task_id, reminder, workspace_id, occurrence, fire_at)
		SELECT id, 'b15', workspace_id, '2026-12-01', '2026-12-01T09:45:00Z' FROM task WHERE workspace_id = $1`, d.WorkspaceID)

	var out, errb bytes.Buffer
	code := run(ctx, []string{"trash-purge"}, func(k string) string { return env[k] }, &out, &errb)
	if code != 0 {
		t.Fatalf("trash-purge: %d %q", code, errb.String())
	}
	if got, want := out.String(), "purged workspaces=1 batches=3 rows=3\n"; got != want {
		t.Fatalf("stdout = %q, want %q", got, want)
	}
	var n int
	if err := pool.QueryRow(ctx, "SELECT count(*) FROM task WHERE deleted_at IS NOT NULL").Scan(&n); err != nil || n != 1 {
		t.Fatalf("trashed tasks left = %d, err = %v", n, err)
	}
	if err := pool.QueryRow(ctx, "SELECT count(*) FROM goal WHERE deleted_at IS NOT NULL").Scan(&n); err != nil || n != 1 {
		t.Fatalf("trashed goals left = %d, err = %v", n, err)
	}
	if err := pool.QueryRow(ctx, "SELECT count(*) FROM changes WHERE workspace_id = $1 AND op = 5", d.WorkspaceID).Scan(&n); err != nil {
		t.Fatal(err)
	}
	if n != 3 {
		t.Fatalf("purge changes = %d", n)
	}
	if err := pool.QueryRow(ctx, "SELECT count(*) FROM reminder_queue q JOIN task t ON t.id = q.task_id").Scan(&n); err != nil || n != 1 {
		t.Fatalf("queue rows left = %d (want the kept task's), err = %v", n, err)
	}
	if left := countRows(t, ctx, pool, "reminder_queue"); left != 1 {
		t.Fatalf("queue rows = %d", left)
	}

	out.Reset()
	errb.Reset()
	if code := run(ctx, []string{"trash-purge"}, func(k string) string { return env[k] }, &out, &errb); code != 0 || out.String() != "purged workspaces=0 batches=0 rows=0\n" {
		t.Fatalf("second run: %d %q %q", code, out.String(), errb.String())
	}
}

// dev-reminders-due makes one task's queue rows due now, clears their leases and wakes the loop.
func TestDevRemindersDue(t *testing.T) {
	ctx, env := migratedEnv(t)
	d := runDev(t, ctx, env, "due@example.com")
	pool, err := db.Open(ctx, env["DATABASE_URL"])
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	var inbox string
	if err := pool.QueryRow(ctx, "SELECT id::text FROM list WHERE workspace_id = $1 AND kind = 'inbox'", d.WorkspaceID).Scan(&inbox); err != nil {
		t.Fatal(err)
	}
	newTask := func() string {
		t.Helper()
		var id string
		if err := pool.QueryRow(ctx, `INSERT INTO task (id, workspace_id, list_id, title, status, sort_key, schedule_kind, created_at, updated_at)
			VALUES (gen_random_uuid(), $1, $2, 't', 'todo', 'a1', 'none', now(), now()) RETURNING id::text`, d.WorkspaceID, inbox).Scan(&id); err != nil {
			t.Fatal(err)
		}
		return id
	}
	target, other := newTask(), newTask()
	queueRow := `INSERT INTO reminder_queue (task_id, reminder, workspace_id, occurrence, fire_at, claim, claimed_until)
		VALUES ($1, $2, $3, '2027-01-01', '2027-01-01T09:00:00Z', $4, $5)`
	for _, args := range [][]any{
		{target, "b15", d.WorkspaceID, nil, nil},
		{target, "b0", d.WorkspaceID, "0198f2c0-7b1e-7000-8000-0000000000aa", "2027-01-01T09:02:00Z"},
		{other, "b15", d.WorkspaceID, nil, nil},
	} {
		if _, err := pool.Exec(ctx, queueRow, args...); err != nil {
			t.Fatal(err)
		}
	}

	listen, err := pgx.Connect(ctx, env["DATABASE_URL"])
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = listen.Close(ctx) }()
	if _, err := listen.Exec(ctx, "LISTEN tp_reminders"); err != nil {
		t.Fatal(err)
	}

	before := time.Now()
	var out, errb bytes.Buffer
	if code := run(ctx, []string{"dev-reminders-due", "--task", target}, func(k string) string { return env[k] }, &out, &errb); code != 0 {
		t.Fatalf("dev-reminders-due: %d %q", code, errb.String())
	}
	if got, want := out.String(), "due 2 reminders\n"; got != want {
		t.Fatalf("stdout = %q, want %q", got, want)
	}
	wctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	if _, err := listen.WaitForNotification(wctx); err != nil {
		t.Fatalf("no notification: %v", err)
	}
	rows, err := pool.Query(ctx, "SELECT task_id::text, fire_at, claim IS NOT NULL FROM reminder_queue")
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	for rows.Next() {
		var id string
		var fire time.Time
		var claimed bool
		if err := rows.Scan(&id, &fire, &claimed); err != nil {
			t.Fatal(err)
		}
		due := !fire.After(time.Now()) && fire.After(before.Add(-time.Second))
		if id == target && (!due || claimed) || id == other && due {
			t.Fatalf("task %s: fire %v, claimed %v", id, fire, claimed)
		}
	}
}

func TestBlobSetupAndCheck(t *testing.T) {
	c := blobtest.Start(t)
	env := map[string]string{
		"DATABASE_URL": "postgres://unused", "TP_BLOB_ENDPOINT": c.Endpoint, "TP_BLOB_REGION": c.Region, "TP_BLOB_BUCKET": c.Bucket,
		"TP_BLOB_ACCESS_KEY_ID": c.AccessKeyID, "TP_BLOB_SECRET_ACCESS_KEY": c.SecretAccessKey,
	}
	ctx := context.Background()
	var out, errb bytes.Buffer
	if code := run(ctx, []string{"blob-setup"}, func(k string) string { return env[k] }, &out, &errb); code != 0 {
		t.Fatalf("blob-setup: code=%d stdout=%q stderr=%q", code, out.String(), errb.String())
	}
	out.Reset()
	if code := run(ctx, []string{"blob-check", "--origin", "http://localhost:4174"}, func(k string) string { return env[k] }, &out, &errb); code != 0 {
		t.Fatalf("blob-check: code=%d stdout=%q stderr=%q", code, out.String(), errb.String())
	}
	for _, step := range []string{"presign put", "preflight", "put", "head", "presigned get", "delete prefix"} {
		if !strings.Contains(out.String(), step+": ok") {
			t.Errorf("stdout %q lacks %q", out.String(), step+": ok")
		}
	}

	// An origin outside the CORS rule fails at the preflight, and the object is cleaned up.
	out.Reset()
	errb.Reset()
	code := run(ctx, []string{"blob-check", "--origin", "https://elsewhere.example.com"}, func(k string) string { return env[k] }, &out, &errb)
	if code != 1 || !strings.Contains(errb.String(), "preflight") {
		t.Fatalf("blob-check from another origin: code=%d stdout=%q stderr=%q", code, out.String(), errb.String())
	}
	s, err := blob.New(ctx, c)
	if err != nil {
		t.Fatal(err)
	}
	if n, err := s.DeletePrefix(ctx, "blob-check/"); err != nil || n != 0 {
		t.Fatalf("objects left behind: %d (%v)", n, err)
	}
}

// storage-quota sets the override in bytes, default clears it, and it prints the old and the new value.
func TestStorageQuota(t *testing.T) {
	ctx, env := migratedEnv(t)
	d := runDev(t, ctx, env, "quota@example.test")
	getenv := func(k string) string { return env[k] }
	pool, err := db.Open(ctx, env["DATABASE_URL"])
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	stored := func() (v *int64) {
		t.Helper()
		if err := pool.QueryRow(ctx, "SELECT storage_quota_bytes FROM app_user WHERE id = $1", d.UserID).Scan(&v); err != nil {
			t.Fatal(err)
		}
		return v
	}
	quota := func(args ...string) (int, string, string) {
		var out, errb bytes.Buffer
		code := run(ctx, append([]string{"storage-quota"}, args...), getenv, &out, &errb)
		return code, out.String(), errb.String()
	}

	code, out, errs := quota("Quota@Example.test", "10GB") // the address is matched like dev-session's
	if code != 0 || out != "storage quota: default (1 GB, 1073741824 bytes) → 10 GB (10737418240 bytes)\n" {
		t.Fatalf("10GB: %d %q %q", code, out, errs)
	}
	if v := stored(); v == nil || *v != 10737418240 {
		t.Fatalf("stored %v, want 10737418240", v)
	}
	if code, out, errs = quota("quota@example.test", "500mb"); code != 0 || out != "storage quota: 10 GB (10737418240 bytes) → 500 MB (524288000 bytes)\n" {
		t.Fatalf("500mb: %d %q %q", code, out, errs)
	}
	if v := stored(); v == nil || *v != 524288000 {
		t.Fatalf("stored %v, want 524288000", v)
	}
	if code, out, errs = quota("quota@example.test", "10XB"); code != 2 || out != "" || !strings.Contains(errs, "invalid size") {
		t.Fatalf("10XB: %d %q %q", code, out, errs)
	}
	if v := stored(); v == nil || *v != 524288000 {
		t.Fatalf("a refused size changed the quota: %v", v)
	}
	if code, out, errs = quota("quota@example.test", "default"); code != 0 || out != "storage quota: 500 MB (524288000 bytes) → default (1 GB, 1073741824 bytes)\n" {
		t.Fatalf("default: %d %q %q", code, out, errs)
	}
	if v := stored(); v != nil {
		t.Fatalf("stored %v, want NULL", *v)
	}

	// An unknown address exits 1 with a clear message and changes nothing.
	if code, out, errs = quota("nobody@example.test", "10GB"); code != 1 || out != "" || !strings.Contains(errs, "no user with that email address") {
		t.Fatalf("unknown: %d %q %q", code, out, errs)
	}
	var withOverride int
	if err := pool.QueryRow(ctx, "SELECT count(*) FROM app_user WHERE storage_quota_bytes IS NOT NULL").Scan(&withOverride); err != nil || withOverride != 0 {
		t.Fatalf("users with an override: %d, %v", withOverride, err)
	}
}

// attachment-gc purges an attachment unreferenced for 31 days and keeps a younger one, and a life photo unused for as
// long; blob-sweep then deletes their objects.
func TestAttachmentGCAndBlobSweep(t *testing.T) {
	ctx, env := migratedEnv(t)
	d := runDev(t, ctx, env, "gc@example.test")
	c := blobtest.Start(t)
	env["TP_BLOB_ENDPOINT"], env["TP_BLOB_REGION"], env["TP_BLOB_BUCKET"] = c.Endpoint, c.Region, c.Bucket
	env["TP_BLOB_ACCESS_KEY_ID"], env["TP_BLOB_SECRET_ACCESS_KEY"] = c.AccessKeyID, c.SecretAccessKey
	getenv := func(k string) string { return env[k] }
	pool, err := db.Open(ctx, env["DATABASE_URL"])
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	var inbox string
	if err := pool.QueryRow(ctx, "SELECT id::text FROM list WHERE workspace_id = $1 AND kind = 'inbox'", d.WorkspaceID).Scan(&inbox); err != nil {
		t.Fatal(err)
	}
	task := "00000000-0000-4000-8000-000000000001"
	if _, err := pool.Exec(ctx, `INSERT INTO task (id, workspace_id, list_id, title, status, sort_key, schedule_kind)
		VALUES ($1, $2, $3, 't', 'todo', 'a1', 'none')`, task, d.WorkspaceID, inbox); err != nil {
		t.Fatal(err)
	}
	ins := `INSERT INTO attachment (id, workspace_id, task_id, kind, name, mime, size_bytes, upload_state, ready_at, referenced, unreferenced_since, created_at, updated_at)
		VALUES ($1, $2, $3, 'file', 'a.pdf', 'application/pdf', 10, 'ready', now(), false, now() - make_interval(days => $4::int), now() - interval '60 days', now())`
	oldID, youngID := "00000000-0000-4000-8000-0000000000a1", "00000000-0000-4000-8000-0000000000a2"
	for id, days := range map[string]int{oldID: 31, youngID: 29} {
		if _, err := pool.Exec(ctx, ins, id, d.WorkspaceID, task, days); err != nil {
			t.Fatal(err)
		}
	}
	store, err := blob.New(ctx, c)
	if err != nil {
		t.Fatal(err)
	}
	key := "ws/" + d.WorkspaceID + "/" + oldID + "/o"
	put, err := store.PresignPut(ctx, key, "text/plain", 1, time.Hour)
	if err != nil {
		t.Fatal(err)
	}
	req, _ := http.NewRequestWithContext(ctx, http.MethodPut, put.URL, strings.NewReader("x"))
	req.Header.Set("Content-Type", "text/plain")
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	_ = res.Body.Close()
	if res.StatusCode != http.StatusOK {
		t.Fatalf("upload: status %d", res.StatusCode)
	}

	if _, err := pool.Exec(ctx, `INSERT INTO life_photo (id, workspace_id, mime, size_bytes, unused_since)
		VALUES (gen_random_uuid(), $1, 'image/webp', 10, now() - interval '31 days'), (gen_random_uuid(), $1, 'image/webp', 10, now() - interval '29 days')`, d.WorkspaceID); err != nil {
		t.Fatal(err)
	}

	var out, errb bytes.Buffer
	if code := run(ctx, []string{"attachment-gc"}, getenv, &out, &errb); code != 0 || out.String() != "purged attachments=1\ndeleted life photos=1\n" {
		t.Fatalf("attachment-gc: %d %q %q", code, out.String(), errb.String())
	}
	if n := countRows(t, ctx, pool, "attachment"); n != 1 {
		t.Fatalf("attachments left = %d, want the young one", n)
	}
	if n := countRows(t, ctx, pool, "life_photo"); n != 1 {
		t.Fatalf("life photos left = %d, want the young one", n)
	}
	if n := countRows(t, ctx, pool, "blob_deletion"); n != 3 {
		t.Fatalf("outbox rows = %d, want the attachment's prefix twice and the photo's once", n)
	}
	var purges int
	if err := pool.QueryRow(ctx, "SELECT count(*) FROM changes WHERE workspace_id = $1 AND entity = 6 AND op = 5", d.WorkspaceID).Scan(&purges); err != nil || purges != 1 {
		t.Fatalf("purge changes = %d, %v", purges, err)
	}

	// The attachment's first pass and the photo's are due now: the attachment's second waits two hours.
	out.Reset()
	errb.Reset()
	if code := run(ctx, []string{"blob-sweep"}, getenv, &out, &errb); code != 0 || out.String() != "deleted prefixes=2\n" {
		t.Fatalf("blob-sweep: %d %q %q", code, out.String(), errb.String())
	}
	if _, err := store.Head(ctx, key); !errors.Is(err, blob.ErrNotFound) {
		t.Fatalf("the object after blob-sweep: %v", err)
	}
	if n := countRows(t, ctx, pool, "blob_deletion"); n != 1 {
		t.Fatalf("outbox rows = %d, want the +2h one", n)
	}
}

func TestDevSessionStdio(t *testing.T) {
	ctx, env := migratedEnv(t)
	getenv := func(k string) string { return env[k] }
	in := strings.NewReader(strings.Join([]string{
		`{"email":"a@example.com","show_completed":true}`,
		`{"email":"A@EXAMPLE.COM","show_completed":false}`,
		`{"email":"b@example.com","show_completed":false}`,
	}, "\n") + "\n")
	var out, errb bytes.Buffer
	if code := runWithStdin(ctx, []string{"dev-session", "--stdio"}, getenv, in, &out, &errb); code != 0 {
		t.Fatalf("dev-session --stdio: %d %q", code, errb.String())
	}
	lines := strings.Split(strings.TrimSpace(out.String()), "\n")
	if len(lines) != 3 {
		t.Fatalf("got %d lines: %q", len(lines), out.String())
	}
	var got [3]devSessionResult
	for i, l := range lines {
		if err := json.Unmarshal([]byte(l), &got[i]); err != nil {
			t.Fatalf("line %d: %v (%q)", i, err, l)
		}
		if got[i].InboxID == "" || got[i].Session == "" || got[i].WorkspaceID == "" {
			t.Fatalf("line %d missing fields: %+v", i, got[i])
		}
	}
	if got[0].UserID != got[1].UserID || got[0].WorkspaceID != got[1].WorkspaceID || got[0].InboxID != got[1].InboxID {
		t.Fatalf("same email must reuse user/workspace/inbox: %+v vs %+v", got[0], got[1])
	}
	if got[0].Session == got[1].Session {
		t.Fatalf("each call must mint a distinct session")
	}
	if got[2].UserID == got[0].UserID || got[2].WorkspaceID == got[0].WorkspaceID {
		t.Fatalf("distinct email must get distinct user/workspace")
	}
}

// dev-session's accounts are not pending the welcome tour (e2e specs start on the planner), unless the request asks
// for "onboarding": true (onboarding spec §5).
func TestDevSessionOnboarding(t *testing.T) {
	ctx, env := migratedEnv(t)
	getenv := func(k string) string { return env[k] }
	in := strings.NewReader(`{"email":"seen@example.com","life_pages":true}` + "\n" + `{"email":"new@example.com","onboarding":true}` + "\n")
	var out, errb bytes.Buffer
	if code := runWithStdin(ctx, []string{"dev-session", "--stdio"}, getenv, in, &out, &errb); code != 0 {
		t.Fatalf("dev-session --stdio: %d %q", code, errb.String())
	}
	lines := strings.Split(strings.TrimSpace(out.String()), "\n")
	if len(lines) != 2 {
		t.Fatalf("got %d lines: %q", len(lines), out.String())
	}
	pool, err := db.Open(ctx, env["DATABASE_URL"])
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	for i, want := range []bool{false, true} {
		var d devSessionResult
		if err := json.Unmarshal([]byte(lines[i]), &d); err != nil {
			t.Fatal(err)
		}
		var done bool
		if err := pool.QueryRow(ctx, `SELECT onboarding_pending FROM user_settings WHERE workspace_id = $1`, d.WorkspaceID).Scan(&done); err != nil {
			t.Fatal(err)
		}
		if done != want {
			t.Errorf("line %d: onboarding_pending = %v, want %v", i, done, want)
		}
		// The change log agrees with the row (a client pulling from 0 sees the same value), so the change is a
		// system mutation, not a bare UPDATE.
		var raw []byte
		if err := pool.QueryRow(ctx, `SELECT row FROM changes WHERE workspace_id = $1 AND entity = $2 ORDER BY sync_id DESC LIMIT 1`, d.WorkspaceID, int16(pb.EntityKind_ENTITY_KIND_USER_SETTINGS)).Scan(&raw); err != nil {
			t.Fatal(err)
		}
		var logged pb.UserSettings
		if err := proto.Unmarshal(raw, &logged); err != nil {
			t.Fatal(err)
		}
		if logged.GetOnboardingPending() != want {
			t.Errorf("line %d: the change log's settings read onboarding_pending = %v, want %v", i, logged.GetOnboardingPending(), want)
		}
		// Life pages on for the line that asks, never chosen for the other (ADR 0111).
		if on := logged.GetLifePages() == pb.LifePages_LIFE_PAGES_ON; on == want {
			t.Errorf("line %d: life_pages = %v", i, logged.GetLifePages())
		}
	}
}

func TestDevSeed(t *testing.T) {
	ctx, env := migratedEnv(t)
	getenv := func(k string) string { return env[k] }
	var out, errb bytes.Buffer
	if code := run(ctx, []string{"dev-session", "--email", "seed@example.com", "--show-completed"}, getenv, &out, &errb); code != 0 {
		t.Fatalf("dev-session: %d %q", code, errb.String())
	}
	var d devSessionResult
	if err := json.Unmarshal(out.Bytes(), &d); err != nil {
		t.Fatal(err)
	}

	tagID := uuid.Must(uuid.NewV7()).String()
	todoID := uuid.Must(uuid.NewV7()).String()
	doneID := uuid.Must(uuid.NewV7()).String()
	seriesID := uuid.Must(uuid.NewV7()).String()
	linkID := uuid.Must(uuid.NewV7()).String()
	startAt := time.Date(2026, 11, 21, 9, 0, 0, 0, time.UTC)
	endAt := startAt.Add(30 * time.Minute)
	push := &pb.Push{
		WorkspaceId: d.WorkspaceID,
		Mutations: []*pb.Mutation{
			{
				Id: tagID, Entity: pb.EntityKind_ENTITY_KIND_TAG, Op: pb.Op_OP_CREATE,
				Patch: &pb.Mutation_Tag{Tag: &pb.Tag{Id: tagID, Name: "work", Color: "blue", SortKey: "a0"}},
			},
			{
				Id: todoID, Entity: pb.EntityKind_ENTITY_KIND_TASK, Op: pb.Op_OP_CREATE,
				Patch: &pb.Mutation_Task{Task: &pb.Task{
					Id: todoID, ListId: d.InboxID, Title: "Covered task", DescriptionMd: "hello",
					Status: pb.TaskStatus_TASK_STATUS_TODO, SortKey: "a0", ScheduleKind: pb.ScheduleKind_SCHEDULE_KIND_NONE,
					Cover: &pb.TaskCover{
						Source: pb.CoverSource_COVER_SOURCE_UNSPLASH, Ref: "https://images.unsplash.com/photo-1",
						Color: "#112233", FocusX: 50, FocusY: 50, PhotoId: "p1", AuthorName: "Ada", AuthorUsername: "ada",
					},
				}},
			},
			{
				Id: doneID, Entity: pb.EntityKind_ENTITY_KIND_TASK, Op: pb.Op_OP_CREATE,
				Patch: &pb.Mutation_Task{Task: &pb.Task{
					Id: doneID, ListId: d.InboxID, Title: "Done task", Status: pb.TaskStatus_TASK_STATUS_DONE,
					SortKey: "a1", ScheduleKind: pb.ScheduleKind_SCHEDULE_KIND_NONE,
				}},
			},
			{
				Id: seriesID, Entity: pb.EntityKind_ENTITY_KIND_TASK, Op: pb.Op_OP_CREATE,
				Patch: &pb.Mutation_Task{Task: &pb.Task{
					Id: seriesID, ListId: d.InboxID, Title: "Daily standup", Status: pb.TaskStatus_TASK_STATUS_TODO,
					SortKey: "a2", ScheduleKind: pb.ScheduleKind_SCHEDULE_KIND_TIMED,
					StartAt: timestamppb.New(startAt), EndAt: timestamppb.New(endAt), Tz: "UTC",
					Rrule: "FREQ=DAILY", RepeatMode: pb.RepeatMode_REPEAT_MODE_DUE,
				}},
			},
			{
				Id: linkID, Entity: pb.EntityKind_ENTITY_KIND_TASK_TAG, Op: pb.Op_OP_CREATE,
				Patch: &pb.Mutation_TaskTag{TaskTag: &pb.TaskTag{Id: linkID, TaskId: todoID, TagId: tagID}},
			},
		},
	}
	raw, err := proto.Marshal(push)
	if err != nil {
		t.Fatal(err)
	}
	out.Reset()
	errb.Reset()
	if code := runWithStdin(ctx, []string{"dev-seed"}, getenv, bytes.NewReader(raw), &out, &errb); code != 0 {
		t.Fatalf("dev-seed: %d %q", code, errb.String())
	}
	if out.String() != "seeded tags=1 tasks=3 task_tags=1\n" {
		t.Fatalf("stdout = %q", out.String())
	}

	// Bootstrap through the real engine decodes every seeded entity (cover protojson included).
	pool, err := db.Open(ctx, env["DATABASE_URL"])
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	eng := engine.New(pool, entity.Default(entity.Options{}), noopPub{}, time.Now)
	snap, err := eng.Bootstrap(ctx, uuid.MustParse(d.WorkspaceID))
	if err != nil {
		t.Fatalf("bootstrap: %v", err)
	}
	if len(snap.Tags) != 1 || len(snap.Tasks) != 3 || len(snap.TaskTags) != 1 {
		t.Fatalf("snapshot counts: tags=%d tasks=%d task_tags=%d", len(snap.Tags), len(snap.Tasks), len(snap.TaskTags))
	}
	var sawCover, sawDone, sawSeries bool
	for _, tk := range snap.Tasks {
		switch tk.Id {
		case todoID:
			sawCover = tk.Cover != nil && tk.Cover.PhotoId == "p1"
		case doneID:
			sawDone = tk.Status == pb.TaskStatus_TASK_STATUS_DONE && tk.CompletedAt != nil
		case seriesID:
			sawSeries = tk.Rrule == "FREQ=DAILY" && tk.ScheduleKind == pb.ScheduleKind_SCHEDULE_KIND_TIMED
		}
	}
	if !sawCover || !sawDone || !sawSeries {
		t.Fatalf("decoded tasks: cover=%v done=%v series=%v", sawCover, sawDone, sawSeries)
	}
}

// billing-grant --email --lifetime comps a Lifetime through the billing block (billing spec §5.1).
func TestBillingGrant(t *testing.T) {
	ctx, env := migratedEnv(t)
	d := runDev(t, ctx, env, "friend@example.test")
	on := map[string]string{"TP_PADDLE_API_KEY": "k", "TP_PADDLE_WEBHOOK_SECRET": "s", "TP_PADDLE_CLIENT_TOKEN": "c",
		"TP_PADDLE_PRICE_MONTHLY": "pri_m", "TP_PADDLE_PRICE_YEARLY": "pri_y", "TP_PADDLE_PRICE_YEAR_PASS": "pri_p", "TP_PADDLE_LIFETIME_PRODUCT": "pro_l"}
	grant := func(extra map[string]string, args ...string) (int, string, string) {
		var out, errb bytes.Buffer
		code := run(ctx, append([]string{"billing-grant"}, args...), func(k string) string {
			if v, ok := extra[k]; ok {
				return v
			}
			return env[k]
		}, &out, &errb)
		return code, out.String(), errb.String()
	}

	if code, _, errs := grant(on, "--email", "friend@example.test"); code != 2 || !strings.Contains(errs, "usage: worker") {
		t.Fatalf("without --lifetime: %d %q", code, errs)
	}
	if code, _, errs := grant(nil, "--email", "friend@example.test", "--lifetime"); code != 1 || !strings.Contains(errs, "billing is off") {
		t.Fatalf("billing off: %d %q", code, errs)
	}
	if code, _, errs := grant(on, "--email", "nobody@example.test", "--lifetime"); code != 1 || !strings.Contains(errs, "no account with that email address") {
		t.Fatalf("unknown: %d %q", code, errs)
	}
	code, out, errs := grant(on, "--email", " Friend@Example.test ", "--lifetime")
	if code != 0 || out != "billing-grant: friend@example.test now has a lifetime\n" {
		t.Fatalf("grant: %d %q %q", code, out, errs)
	}
	pool, err := db.Open(ctx, env["DATABASE_URL"])
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	var plan string
	var comp bool
	if err := pool.QueryRow(ctx, `SELECT e.plan, b.comp_lifetime FROM entitlement e JOIN billing_account b ON b.user_id = e.user_id
		WHERE e.user_id = $1`, d.UserID).Scan(&plan, &comp); err != nil || plan != "lifetime" || !comp {
		t.Fatalf("stored plan = %q comp = %v (%v), want lifetime", plan, comp, err)
	}
}

// billing-events replays Paddle's events list through the webhook's processing, page after page, from --since:
// idempotent by event id, so a second run changes nothing.
func TestBillingEvents(t *testing.T) {
	ctx, env := migratedEnv(t)
	d := runDev(t, ctx, env, "replay@example.test")
	raw, err := os.ReadFile("../../internal/billing/paddle/testdata/transaction_completed_lifetime.json")
	if err != nil {
		t.Fatal(err)
	}
	lifetime := strings.NewReplacer("{{EVENT_ID}}", "evt_02", "{{OCCURRED_AT}}", "2026-12-04T10:00:00Z", "{{USER_ID}}", d.UserID,
		"{{TXN_ID}}", "txn_replay", "{{CUSTOMER_ID}}", "ctm_replay", "{{AMOUNT}}", "4900").Replace(string(raw))
	var afters []string
	var mu sync.Mutex
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/events" || r.Header.Get("Authorization") != "Bearer pdl_sdbx_apikey_fake" {
			http.Error(w, "unexpected", http.StatusBadRequest)
			return
		}
		after := r.URL.Query().Get("after")
		mu.Lock()
		afters = append(afters, after)
		mu.Unlock()
		w.Header().Set("Content-Type", "application/json")
		switch after {
		case "", "evt_00":
			_, _ = w.Write([]byte(`{"data":[{"event_id":"evt_01","event_type":"customer.created","occurred_at":"2026-12-04T09:59:00Z","data":{"id":"ctm_replay"}}],
				"meta":{"pagination":{"per_page":1,"has_more":true}}}`))
		case "evt_01":
			_, _ = w.Write([]byte(`{"data":[` + lifetime + `],"meta":{"pagination":{"per_page":1,"has_more":false}}}`))
		default:
			http.Error(w, "unexpected cursor", http.StatusBadRequest)
		}
	}))
	defer srv.Close()
	on := map[string]string{"TP_PADDLE_API_KEY": "pdl_sdbx_apikey_fake", "TP_PADDLE_WEBHOOK_SECRET": "pdl_ntfset_fake",
		"TP_PADDLE_CLIENT_TOKEN": "test_fake", "TP_PADDLE_PRICE_MONTHLY": "pri_monthly_fake", "TP_PADDLE_PRICE_YEARLY": "pri_yearly_fake", "TP_PADDLE_PRICE_YEAR_PASS": "pri_pass_fake",
		"TP_PADDLE_LIFETIME_PRODUCT": "pro_lifetime_fake", "TP_PADDLE_API_BASE": srv.URL}
	replay := func(extra map[string]string, args ...string) (int, string, string) {
		var out, errb bytes.Buffer
		code := run(ctx, append([]string{"billing-events"}, args...), func(k string) string {
			if v, ok := extra[k]; ok {
				return v
			}
			return env[k]
		}, &out, &errb)
		return code, out.String(), errb.String()
	}

	if code, _, errs := replay(on, "--since"); code != 2 || !strings.Contains(errs, "usage: worker") {
		t.Fatalf("--since without an id: %d %q", code, errs)
	}
	if code, _, errs := replay(nil); code != 1 || !strings.Contains(errs, "billing is off") {
		t.Fatalf("billing off: %d %q", code, errs)
	}
	pool, err := db.Open(ctx, env["DATABASE_URL"])
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	// The server opened the transaction (its checkout): only such a Lifetime transaction grants it.
	if _, err := pool.Exec(ctx, `INSERT INTO billing_lifetime_checkout (paddle_transaction_id, user_id, amount_minor, created_at)
		VALUES ('txn_replay', $1, 4900, now())`, d.UserID); err != nil {
		t.Fatal(err)
	}
	code, out, errs := replay(on, "--since", "evt_00")
	if code != 0 || out != "billing-events: 2 events read\n" {
		t.Fatalf("replay: %d %q %q", code, out, errs)
	}
	plan := func() string {
		var p string
		if err := pool.QueryRow(ctx, "SELECT plan FROM entitlement WHERE user_id = $1", d.UserID).Scan(&p); err != nil {
			t.Fatal(err)
		}
		return p
	}
	if p := plan(); p != "lifetime" {
		t.Fatalf("plan = %q, want lifetime", p)
	}
	// From the oldest, again: the same events, nothing new.
	if code, out, errs := replay(on); code != 0 || out != "billing-events: 2 events read\n" {
		t.Fatalf("second replay: %d %q %q", code, out, errs)
	}
	var events, purchases int
	if err := pool.QueryRow(ctx, "SELECT (SELECT count(*) FROM billing_event), (SELECT count(*) FROM billing_purchase)").Scan(&events, &purchases); err != nil ||
		events != 2 || purchases != 1 {
		t.Fatalf("events %d, purchases %d (%v); want 2 and 1", events, purchases, err)
	}
	mu.Lock()
	defer mu.Unlock()
	if strings.Join(afters, ",") != "evt_00,evt_01,,evt_01" {
		t.Fatalf("cursors = %q", afters)
	}
}

// dev-billing-set (dev and e2e only, ruling R9) writes an account's entitlement through the sync engine, whether
// billing is on or off: a trial ending at the given instant (expired when past), or "none", a lifetime without an
// end. Each write is a change devices pull; writing what is stored writes nothing.
func TestDevBillingSet(t *testing.T) {
	ctx, env := migratedEnv(t)
	d := runDev(t, ctx, env, "expire@example.test")
	set := func(environ map[string]string, args ...string) (int, string, string) {
		var out, errb bytes.Buffer
		code := run(ctx, append([]string{"dev-billing-set"}, args...), func(k string) string { return environ[k] }, &out, &errb)
		return code, out.String(), errb.String()
	}
	for name, args := range map[string][]string{
		"no flags":         {},
		"no access-until":  {"--email", "expire@example.test"},
		"no email":         {"--access-until", "none"},
		"bad access-until": {"--email", "expire@example.test", "--access-until", "tomorrow"},
		"positional":       {"--email", "expire@example.test", "--access-until", "none", "extra"},
	} {
		if code, _, errs := set(env, args...); code != 2 || !strings.Contains(errs, "usage: worker") {
			t.Fatalf("%s: %d %q", name, code, errs)
		}
	}
	if code, out, errs := set(prodEnv(t), "--email", "expire@example.test", "--access-until", "none"); code != 1 ||
		!strings.Contains(errs, "dev-billing-set is disabled when TP_ENV=prod") || out != "" {
		t.Fatalf("prod: %d %q %q", code, out, errs)
	}
	if code, _, errs := set(env, "--email", "nobody@example.test", "--access-until", "none"); code != 1 || !strings.Contains(errs, "no account with that email address") {
		t.Fatalf("unknown: %d %q", code, errs)
	}

	pool, err := db.Open(ctx, env["DATABASE_URL"])
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	stored := func() (plan string, until *time.Time, changes int) {
		t.Helper()
		if err := pool.QueryRow(ctx, `SELECT plan, access_until, (SELECT count(*) FROM changes c WHERE c.workspace_id = e.workspace_id AND c.entity = $2)
			FROM entitlement e WHERE e.user_id = $1`, d.UserID, int(pb.EntityKind_ENTITY_KIND_ENTITLEMENT)).Scan(&plan, &until, &changes); err != nil {
			t.Fatal(err)
		}
		return plan, until, changes
	}

	code, out, errs := set(env, "--email", " Expire@Example.test ", "--access-until", "2026-12-01T10:00:00Z")
	if code != 0 || out != "dev-billing-set: expire@example.test has access until 2026-12-01T10:00:00Z\n" {
		t.Fatalf("expire: %d %q %q", code, out, errs)
	}
	want := time.Date(2026, 12, 1, 10, 0, 0, 0, time.UTC)
	if plan, until, changes := stored(); plan != "trial" || until == nil || !until.Equal(want) || changes != 1 {
		t.Fatalf("after expire: plan %q until %v changes %d, want trial until %v and one change", plan, until, changes, want)
	}

	code, out, errs = set(env, "--email", "expire@example.test", "--access-until", "none")
	if code != 0 || out != "dev-billing-set: expire@example.test has access with no end\n" {
		t.Fatalf("restore: %d %q %q", code, out, errs)
	}
	if plan, until, changes := stored(); plan != "lifetime" || until != nil || changes != 2 {
		t.Fatalf("after restore: plan %q until %v changes %d, want lifetime without an end and two changes", plan, until, changes)
	}
	if code, _, errs := set(env, "--email", "expire@example.test", "--access-until", "none"); code != 0 {
		t.Fatalf("again: %d %q", code, errs)
	}
	if _, _, changes := stored(); changes != 2 {
		t.Fatalf("writing the stored row again logged a change: %d", changes)
	}
}

// weekly-report --user --now sends one account's report of the week that ended at its last Monday now, outside the
// Monday window, through the configured sender (here the dev log sender's capture), and records the week's row.
func TestWeeklyReport(t *testing.T) {
	ctx, env := migratedEnv(t)
	d := runDev(t, ctx, env, "owner@example.test")
	capture := filepath.Join(t.TempDir(), "mail.jsonl")
	env["TP_MAIL_CAPTURE_FILE"] = capture
	report := func(user string) (int, string, string) {
		var out, errb bytes.Buffer
		code := run(ctx, []string{"weekly-report", "--user", user, "--now"}, func(k string) string { return env[k] }, &out, &errb)
		return code, out.String(), errb.String()
	}
	if code, _, errs := report(d.UserID); code != 1 || !strings.Contains(errs, "under 3 days old") {
		t.Fatalf("a new account: %d %q", code, errs)
	}
	pool, err := db.Open(ctx, env["DATABASE_URL"])
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	if _, err := pool.Exec(ctx, `UPDATE app_user SET created_at = now() - interval '10 days' WHERE id = $1`, d.UserID); err != nil {
		t.Fatal(err)
	}
	code, out, errs := report(d.UserID)
	if code != 0 || !strings.Contains(out, "weekly-report: sent") || strings.Contains(out, "owner@example.test") {
		t.Fatalf("report: %d %q %q", code, out, errs)
	}
	b, err := os.ReadFile(capture)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(b), `"to":"owner@example.test"`) || !strings.Contains(string(b), "Your week in todopia") {
		t.Fatalf("capture: %s", b)
	}
	var status string
	if err := pool.QueryRow(ctx, `SELECT status FROM weekly_report WHERE user_id = $1`, d.UserID).Scan(&status); err != nil || status != "sent" {
		t.Fatalf("row = %q, %v", status, err)
	}
	if code, _, errs := report(d.UserID); code != 1 || !strings.Contains(errs, "already sent") {
		t.Fatalf("a second run: %d %q", code, errs)
	}
}
