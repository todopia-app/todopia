//go:build integration

package mailtoken

import (
	"bytes"
	"context"
	"sync"
	"testing"

	"todopia/server/internal/platform/config"
	"todopia/server/internal/platform/db/dbtest"
	"todopia/server/internal/platform/db/q"
)

func TestKeyCreatedOnceAndStable(t *testing.T) {
	ctx := context.Background()
	pool := dbtest.Pool(t)
	qs := q.New(pool)

	var wg sync.WaitGroup
	keys := make([]config.SecretKey, 8)
	errs := make([]error, len(keys))
	for i := range keys {
		wg.Add(1)
		go func() {
			defer wg.Done()
			keys[i], errs[i] = Key(ctx, qs, nil, "test_unsubscribe")
		}()
	}
	wg.Wait()
	for i := range keys {
		if errs[i] != nil {
			t.Fatalf("Key %d: %v", i, errs[i])
		}
		if len(keys[i]) != 32 || !bytes.Equal(keys[i], keys[0]) {
			t.Fatalf("key %d differs from key 0 or is not 32 bytes", i)
		}
	}
	again, err := Key(ctx, qs, nil, "test_unsubscribe")
	if err != nil || !bytes.Equal(again, keys[0]) {
		t.Fatalf("a later Key = %v, %v; want the stored one", again, err)
	}
}

func TestKeyConfiguredWinsAndWritesNothing(t *testing.T) {
	ctx := context.Background()
	pool := dbtest.Pool(t)
	qs := q.New(pool)
	cfg := config.SecretKey("0123456789abcdef0123456789abcdef")
	got, err := Key(ctx, qs, cfg, "test_configured")
	if err != nil || !bytes.Equal(got, cfg) {
		t.Fatalf("Key = %v, %v; want the configured key", got, err)
	}
	var n int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM server_secret WHERE name = 'test_configured'`).Scan(&n); err != nil || n != 0 {
		t.Fatalf("rows = %d, %v; want none", n, err)
	}
}
