//go:build integration

package session_test

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"

	"todopia/server/internal/identity/secret"
	"todopia/server/internal/identity/session"
	"todopia/server/internal/platform/db/q"
)

// The dev account's shared session (ADR 0087).
func TestSharedSession(t *testing.T) {
	pool, s, clk, uid := setup(t)
	ctx := context.Background()
	resolves := func(tok string, want uuid.UUID) {
		t.Helper()
		got, _, ok, err := s.Resolve(ctx, tok)
		if err != nil || ok != (want != uuid.Nil) || got != want {
			t.Fatalf("resolve = %v, %v, %v; want user %v", got, ok, err, want)
		}
	}
	old := create(t, s, uid)
	tok, err := secret.New()
	if err != nil {
		t.Fatal(err)
	}
	if err := s.Share(ctx, uid, "weak"); err == nil {
		t.Fatal("a malformed token was shared")
	}
	if err := s.Share(ctx, uid, tok); err != nil {
		t.Fatal(err)
	}
	resolves(tok, uid)
	resolves(old, uuid.Nil) // the account has the one session: a replaced token stops working

	// Every sign-in of the account ends with the shared token; anyone else's is their own.
	if got := create(t, s, uid); got != tok {
		t.Fatal("a sign-in of the shared account did not give the shared token")
	}
	other := uuid.New()
	if _, err := q.New(pool).CreateUser(ctx, q.CreateUserParams{ID: pgtype.UUID{Bytes: other, Valid: true}, Email: "other@example.com"}); err != nil {
		t.Fatal(err)
	}
	otherTok := create(t, s, other)
	if otherTok == tok {
		t.Fatal("another account got the shared token")
	}

	// Signing out keeps it (the browser drops its cookie); another account's session is deleted as always.
	for _, h := range [][]byte{hash(tok), hash(otherTok)} {
		if err := s.RevokeHash(ctx, pool, h); err != nil {
			t.Fatal(err)
		}
	}
	resolves(tok, uid)
	resolves(otherTok, uuid.Nil)

	// Signing out everywhere deletes it; the next sign-in brings the same token back.
	if err := s.RevokeAll(ctx, pool, uid, nil); err != nil {
		t.Fatal(err)
	}
	resolves(tok, uuid.Nil)
	if got := create(t, s, uid); got != tok {
		t.Fatal("the sign-in after signing out everywhere gave another token")
	}
	resolves(tok, uid)

	// An expired one is renewed at the next start.
	clk.t = clk.t.Add(session.TTL + time.Hour)
	resolves(tok, uuid.Nil)
	if err := s.Share(ctx, uid, tok); err != nil {
		t.Fatal(err)
	}
	resolves(tok, uid)
}
