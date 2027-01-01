//go:build integration

package lifephotos_test

import (
	"context"
	"errors"
	"os"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"todopia/server/internal/platform/db/dbtest"
	"todopia/server/internal/sync/entity"
	"todopia/server/internal/sync/lifephotos"
)

func TestMain(m *testing.M) { os.Exit(dbtest.Main(m)) }

var t0 = time.Date(2026, 12, 31, 4, 30, 0, 0, time.UTC)

const day = 24 * time.Hour

type env struct {
	t        *testing.T
	ctx      context.Context
	pool     *pgxpool.Pool
	user, ws uuid.UUID
}

func newEnv(t *testing.T) *env {
	t.Helper()
	e := &env{t: t, ctx: context.Background(), pool: dbtest.Pool(t)}
	e.user, e.ws = e.workspace()
	return e
}

func (e *env) exec(sql string, args ...any) {
	e.t.Helper()
	if _, err := e.pool.Exec(e.ctx, sql, args...); err != nil {
		e.t.Fatalf("%s: %v", sql, err)
	}
}

func (e *env) workspace() (user, ws uuid.UUID) {
	e.t.Helper()
	user, ws = uuid.New(), uuid.New()
	e.exec(`INSERT INTO app_user (id, email) VALUES ($1, $1::uuid::text || '@example.test')`, user)
	e.exec(`INSERT INTO workspace (id, name, kind, owner_id) VALUES ($1, 'Personal', 'personal', $2)`, ws, user)
	e.exec(`INSERT INTO member (workspace_id, user_id, role) VALUES ($1, $2, 'owner')`, ws, user)
	return user, ws
}

func (e *env) photo(ws uuid.UUID) uuid.UUID {
	e.t.Helper()
	id := uuid.Must(uuid.NewV7())
	e.exec(`INSERT INTO life_photo (id, workspace_id, mime, size_bytes, created_at) VALUES ($1, $2, 'image/webp', 10, $3)`, id, ws, t0.Add(-100*day))
	return id
}

func (e *env) record(ws uuid.UUID, data string) uuid.UUID {
	e.t.Helper()
	id := uuid.Must(uuid.NewV7())
	e.exec(`INSERT INTO life_record (id, workspace_id, collection, key, data) VALUES ($1, $2, 'board', $1::uuid::text, $3)`, id, ws, data)
	return id
}

func (e *env) gc(now time.Time) int64 {
	e.t.Helper()
	n, err := lifephotos.GC(e.ctx, e.pool, now)
	if err != nil {
		e.t.Fatal(err)
	}
	return n
}

// unused is a photo's unused_since (nil while it is used) and whether its row stands.
func (e *env) unused(id uuid.UUID) (since *time.Time, stands bool) {
	e.t.Helper()
	err := e.pool.QueryRow(e.ctx, `SELECT unused_since FROM life_photo WHERE id = $1`, id).Scan(&since)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, false
	}
	if err != nil {
		e.t.Fatal(err)
	}
	return since, true
}

func (e *env) wantUnused(id uuid.UUID, want time.Time) {
	e.t.Helper()
	since, stands := e.unused(id)
	if !stands || (since == nil) != want.IsZero() || (since != nil && !since.Equal(want)) {
		e.t.Fatalf("photo %s: stands %v, unused since %v; want %v", id, stands, since, want)
	}
}

func (e *env) outbox(prefix string) int {
	e.t.Helper()
	var n int
	if err := e.pool.QueryRow(e.ctx, `SELECT count(*) FROM blob_deletion WHERE prefix = $1`, prefix).Scan(&n); err != nil {
		e.t.Fatal(err)
	}
	return n
}

func prefix(ws, id uuid.UUID) string {
	k := lifephotos.Key(ws, id)
	return k[:len(k)-1]
}

// A photo is dated when no record of its workspace mentions it, keeps the first date, loses it when mentioned again, and
// goes 30 days after it, its object through the outbox.
func TestGC(t *testing.T) {
	e := newEnv(t)
	_, ws2 := e.workspace()
	pinned, twoInOne, left, back := e.photo(e.ws), e.photo(e.ws), e.photo(e.ws), e.photo(e.ws)
	elsewhere, alone := e.photo(e.ws), e.photo(ws2)
	e.record(e.ws, `{"photo":"`+pinned.String()+`"}`)
	e.record(e.ws, `{"photos":["`+pinned.String()+`","`+twoInOne.String()+`"]}`)
	e.record(ws2, `{"photo":"`+elsewhere.String()+`"}`) // another workspace's mention does not count

	if n := e.gc(t0); n != 0 {
		t.Fatalf("the first run deleted %d", n)
	}
	e.wantUnused(pinned, time.Time{})
	e.wantUnused(twoInOne, time.Time{})
	for _, id := range []uuid.UUID{left, back, elsewhere, alone} {
		e.wantUnused(id, t0)
	}

	e.record(e.ws, `{"cover":"/api/life/photos/`+back.String()+`"}`)
	if n := e.gc(t0.Add(29 * day)); n != 0 {
		t.Fatalf("day 29 deleted %d", n)
	}
	e.wantUnused(left, t0) // still the first date
	e.wantUnused(back, time.Time{})

	if n := e.gc(t0.Add(30*day + time.Second)); n != 3 {
		t.Fatalf("day 30 deleted %d, want 3", n)
	}
	for ws, ids := range map[uuid.UUID][]uuid.UUID{e.ws: {left, elsewhere}, ws2: {alone}} {
		for _, id := range ids {
			if _, stands := e.unused(id); stands {
				t.Errorf("photo %s stands", id)
			}
			if n := e.outbox(prefix(ws, id)); n != 1 {
				t.Errorf("outbox rows of %s = %d, want 1", id, n)
			}
		}
	}
	for _, id := range []uuid.UUID{pinned, twoInOne, back} {
		e.wantUnused(id, time.Time{})
		if n := e.outbox(prefix(e.ws, id)); n != 0 {
			t.Errorf("a kept photo's prefix is in the outbox")
		}
	}
}

// Nothing is deleted while the owner cannot write (billing), as with the attachments; the next run after it takes it.
func TestGCSkipsWorkspacesWithoutAccess(t *testing.T) {
	e := newEnv(t)
	id := e.photo(e.ws)
	e.gc(t0)
	late := t0.Add(40 * day)
	e.exec(`INSERT INTO entitlement (id, workspace_id, user_id, plan, access_until) VALUES ($2, $1, $2, 'trial', $3)`, e.ws, e.user, late)
	if n := e.gc(late); n != 0 {
		t.Fatalf("deleted %d without access", n)
	}
	e.wantUnused(id, t0)
	e.exec(`UPDATE entitlement SET access_until = NULL`)
	if n := e.gc(late); n != 1 {
		t.Fatalf("deleted %d with access, want 1", n)
	}
}

// Uploading a photo again brings it back: its unused time restarts, and a deletion still waiting is called off.
func TestKeepAndReserveAgain(t *testing.T) {
	e := newEnv(t)
	photos := lifephotos.New(e.pool, entity.Quota{Default: 100}, func() time.Time { return t0 })
	id := e.photo(e.ws)
	e.gc(t0)
	if kept, err := photos.Keep(e.ctx, e.ws, id); err != nil || !kept {
		t.Fatalf("keep: %v %v", kept, err)
	}
	e.wantUnused(id, time.Time{})
	_, ws2 := e.workspace()
	if kept, err := photos.Keep(e.ctx, ws2, id); err != nil || kept {
		t.Fatalf("another workspace kept the photo: %v %v", kept, err)
	}

	e.gc(t0)
	if n := e.gc(t0.Add(31 * day)); n != 1 || e.outbox(prefix(e.ws, id)) != 1 {
		t.Fatalf("deleted %d, outbox %d", n, e.outbox(prefix(e.ws, id)))
	}
	ph := lifephotos.Photo{ID: id, WorkspaceID: e.ws, Mime: "image/png", Size: 100}
	if err := photos.Reserve(e.ctx, e.user, ph); err != nil {
		t.Fatal(err)
	}
	if n := e.outbox(prefix(e.ws, id)); n != 0 {
		t.Fatalf("the deletion still waits: %d rows", n)
	}
	if got, err := photos.Find(e.ctx, e.user, id); err != nil || got != ph {
		t.Fatalf("find: %+v %v", got, err)
	}
	ph.Size = 101 // the row's own old size does not count twice, its new one does
	if err := photos.Reserve(e.ctx, e.user, ph); !errors.Is(err, lifephotos.ErrQuota) {
		t.Fatalf("over the quota: %v", err)
	}
	if got, err := photos.Find(e.ctx, e.user, id); err != nil || got.Size != 100 {
		t.Fatalf("a refused reserve changed the row: %+v %v", got, err)
	}
}
