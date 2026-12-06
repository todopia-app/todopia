package db_test

import (
	"context"
	"testing"

	"todopia/server/internal/platform/db"
)

func TestOpenRejectsMalformedURL(t *testing.T) {
	pool, err := db.Open(context.Background(), "postgres://user@host:notaport/db")
	if err == nil {
		pool.Close()
		t.Fatal("Open accepted a malformed URL")
	}
}

func TestOpenDoesNotConnect(t *testing.T) {
	pool, err := db.Open(context.Background(), "postgres://todopia@127.0.0.1:1/none")
	if err != nil {
		t.Fatalf("Open must be lazy: %v", err)
	}
	pool.Close()
}
