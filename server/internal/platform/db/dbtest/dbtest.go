//go:build integration

// Package dbtest provides the shared Postgres integration-test harness: one
// container per test package, started on first use, and a fresh database per test.
// Migrated databases are copies of one template migrated once per package.
package dbtest

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"net/url"
	"os"
	"sync"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/testcontainers/testcontainers-go"
	tcpostgres "github.com/testcontainers/testcontainers-go/modules/postgres"

	"todopia/server/internal/platform/db"
)

var (
	// startOnce guards baseURL, the admin URL of the server shared by every test in the
	// package, and container, set when this package started one.
	startOnce sync.Once
	baseURL   string
	container *tcpostgres.PostgresContainer
	startErr  error

	// templateOnce guards template, a database migrated once that Pool and MigratedURL copy.
	// templateMu serializes `CREATE DATABASE … TEMPLATE` so tests using t.Parallel() never collide
	// on Postgres' exclusive lock on the template database.
	templateOnce sync.Once
	templateMu   sync.Mutex
	template     string
	templateErr  error
)

// Main is called from a package's TestMain: `os.Exit(dbtest.Main(m))`. The server is
// TESTDB_URL when set, otherwise one postgres:17 container, started by the first test that
// asks for a database (a run that selects none, such as `-run Budget$` in a package without
// budget tests, starts nothing). It removes the template and the container after the run.
func Main(m *testing.M) int {
	code := m.Run()
	ctx := context.Background()
	if template != "" && container == nil {
		if err := drop(ctx, template); err != nil {
			fmt.Fprintln(os.Stderr, "drop template database:", err)
		}
	}
	if container != nil {
		_ = testcontainers.TerminateContainer(container)
	}
	return code
}

func base(t testing.TB) string {
	t.Helper()
	startOnce.Do(func() {
		if baseURL = os.Getenv("TESTDB_URL"); baseURL != "" {
			return
		}
		ctx := context.Background()
		container, startErr = tcpostgres.Run(ctx, "postgres:17",
			tcpostgres.WithDatabase("todopia"),
			tcpostgres.WithUsername("todopia"),
			tcpostgres.WithPassword("todopia"),
			tcpostgres.BasicWaitStrategies(),
		)
		if startErr != nil {
			startErr = fmt.Errorf("start postgres container: %w", startErr)
			return
		}
		if baseURL, startErr = container.ConnectionString(ctx, "sslmode=disable"); startErr != nil {
			startErr = fmt.Errorf("connection string: %w", startErr)
		}
	})
	if startErr != nil {
		t.Fatal(startErr)
	}
	return baseURL
}

// URL returns the URL of a fresh, unmigrated database, dropped on cleanup.
func URL(t *testing.T) string {
	t.Helper()
	return fresh(t, "")
}

// MigratedURL returns the URL of a fresh, fully migrated database (a copy of the package's
// template, dropped on cleanup), without opening a pool.
func MigratedURL(t *testing.T) string {
	t.Helper()
	return fresh(t, migratedTemplate(t))
}

// Pool returns a pool on a fresh, fully migrated database; closed on cleanup. The database is a
// copy of the package's template (`CREATE DATABASE … TEMPLATE`), migrated by db.Migrate on first
// use: the same schema as migrating each database, without running every migration per test.
func Pool(t *testing.T) *pgxpool.Pool {
	t.Helper()
	ctx := context.Background()
	u := MigratedURL(t)
	pool, err := db.Open(ctx, u)
	if err != nil {
		t.Fatalf("open: %v", err)
	}
	t.Cleanup(pool.Close)
	return pool
}

func migratedTemplate(t *testing.T) string {
	t.Helper()
	b := base(t)
	templateOnce.Do(func() {
		ctx := context.Background()
		name := randomName("tp_template_")
		if templateErr = exec(ctx, b, "CREATE DATABASE "+name); templateErr != nil {
			templateErr = fmt.Errorf("create template database: %w", templateErr)
			return
		}
		template = name
		if templateErr = db.Migrate(ctx, withPath(t, b, name)); templateErr != nil {
			templateErr = fmt.Errorf("migrate template database: %w", templateErr)
		}
	})
	if templateErr != nil {
		t.Fatal(templateErr)
	}
	return template
}

// fresh creates a database (a copy of tmpl when set) and returns its URL; dropped on cleanup.
func fresh(t *testing.T, tmpl string) string {
	t.Helper()
	b := base(t)
	name := randomName("tp_test_")
	stmt := "CREATE DATABASE " + name
	if tmpl != "" {
		stmt += " TEMPLATE " + tmpl
		templateMu.Lock()
		defer templateMu.Unlock()
	}
	if err := exec(context.Background(), b, stmt); err != nil {
		t.Fatalf("create database: %v", err)
	}
	t.Cleanup(func() {
		if err := drop(context.Background(), name); err != nil {
			t.Logf("drop database: %v", err)
		}
	})
	return withPath(t, b, name)
}

func drop(ctx context.Context, name string) error {
	return exec(ctx, baseURL, "DROP DATABASE IF EXISTS "+name+" WITH (FORCE)")
}

// exec runs one statement on a new admin connection (CREATE / DROP DATABASE cannot run in a
// transaction block, and a pool would keep a session open on the server).
func exec(ctx context.Context, admin, stmt string) error {
	c, err := pgx.Connect(ctx, admin)
	if err != nil {
		return fmt.Errorf("connect admin database: %w", err)
	}
	defer func() { _ = c.Close(ctx) }()
	_, err = c.Exec(ctx, stmt)
	return err
}

func randomName(prefix string) string {
	buf := make([]byte, 6)
	if _, err := rand.Read(buf); err != nil {
		panic(err)
	}
	return prefix + hex.EncodeToString(buf)
}

// withPath returns base with the database name as its path. pgx's ConnString() returns the
// original string, so the URL is built explicitly.
func withPath(t *testing.T, base, name string) string {
	t.Helper()
	u, err := url.Parse(base)
	if err != nil {
		t.Fatal(err)
	}
	u.Path = "/" + name
	return u.String()
}
