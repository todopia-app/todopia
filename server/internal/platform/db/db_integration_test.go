//go:build integration

package db_test

import (
	"context"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"todopia/server/internal/platform/db"
	"todopia/server/internal/platform/db/dbtest"
	"todopia/server/internal/platform/db/q"
)

func TestMain(m *testing.M) {
	os.Exit(dbtest.Main(m))
}

func TestFreshDatabaseIsolated(t *testing.T) {
	ctx := context.Background()
	u := dbtest.URL(t)
	pool, err := db.Open(ctx, u)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	var name string
	if err := pool.QueryRow(ctx, "SELECT current_database()").Scan(&name); err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(name, "tp_test_") {
		t.Fatalf("connected to %q, want a fresh tp_test_ database", name)
	}
}

func TestMigrateAndQuery(t *testing.T) {
	ctx := context.Background()
	u := dbtest.URL(t)
	if err := db.Migrate(ctx, u); err != nil {
		t.Fatalf("Migrate: %v", err)
	}
	pool, err := db.Open(ctx, u)
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	defer pool.Close()

	now, err := q.New(pool).Now(ctx)
	if err != nil {
		t.Fatalf("Now: %v", err)
	}
	if d := time.Since(now.Time); d < -time.Minute || d > time.Minute {
		t.Fatalf("db time %v too far from local time", now.Time)
	}
}

func TestMigrateIdempotent(t *testing.T) {
	ctx := context.Background()
	u := dbtest.URL(t)
	for i := range 2 {
		if err := db.Migrate(ctx, u); err != nil {
			t.Fatalf("Migrate run %d: %v", i+1, err)
		}
	}
}

func TestMigrateConcurrent(t *testing.T) {
	ctx := context.Background()
	u := dbtest.URL(t)

	var wg sync.WaitGroup
	errs := make([]error, 4)
	for i := range errs {
		wg.Add(1)
		go func() {
			defer wg.Done()
			errs[i] = db.Migrate(ctx, u)
		}()
	}
	wg.Wait()
	for i, err := range errs {
		if err != nil {
			t.Fatalf("Migrate %d: %v", i, err)
		}
	}

	pool, err := db.Open(ctx, u)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	var n int
	if err := pool.QueryRow(ctx, "SELECT count(*) FROM goose_db_version WHERE version_id = 1").Scan(&n); err != nil {
		t.Fatal(err)
	}
	if n != 1 {
		t.Fatalf("version 1 recorded %d times, want 1", n)
	}
}
