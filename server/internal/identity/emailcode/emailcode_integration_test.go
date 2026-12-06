//go:build integration

package emailcode_test

import (
	"context"
	"errors"
	"os"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"todopia/server/internal/identity/emailcode"
	"todopia/server/internal/platform/db/dbtest"
	"todopia/server/internal/platform/db/q"
)

func TestMain(m *testing.M) { os.Exit(dbtest.Main(m)) }

const email = "Ada@Example.com"

type clock struct{ t time.Time }

func (c *clock) now() time.Time { return c.t }

func setup(t *testing.T) (*pgxpool.Pool, *emailcode.Store, *clock) {
	t.Helper()
	pool := dbtest.Pool(t)
	clk := &clock{t: time.Date(2026, 1, 1, 12, 0, 0, 0, time.UTC)}
	return pool, emailcode.New(pool, clk.now), clk
}

func issue(t *testing.T, s *emailcode.Store, pool *pgxpool.Pool, p emailcode.Purpose, pending string) string {
	t.Helper()
	code, err := s.Issue(context.Background(), pool, email, p, pending)
	if err != nil {
		t.Fatal(err)
	}
	return code
}

// wrong returns a 6-digit code that differs from code.
func wrong(code string) string {
	if code == "000000" {
		return "000001"
	}
	return "000000"
}

func attempts(t *testing.T, pool *pgxpool.Pool, p emailcode.Purpose) (n int32, found bool) {
	t.Helper()
	err := pool.QueryRow(context.Background(),
		`SELECT attempts FROM email_token WHERE email = $1 AND purpose = $2`, email, string(p)).Scan(&n)
	if err != nil {
		return 0, false
	}
	return n, true
}

func TestIssueVerifyConsume(t *testing.T) {
	ctx := context.Background()
	pool, s, _ := setup(t)
	code := issue(t, s, pool, emailcode.Signup, "pending-hash")

	tok, err := s.Verify(ctx, "ada@example.com", emailcode.Signup, code) // citext: case-insensitive
	if err != nil {
		t.Fatal(err)
	}
	if tok.Purpose != emailcode.Signup || tok.PendingPasswordHash != "pending-hash" || len(tok.CodeHash) != 32 {
		t.Fatalf("unexpected token: %+v", tok)
	}
	if err := s.Consume(ctx, pool, tok); err != nil {
		t.Fatal(err)
	}
	if _, found := attempts(t, pool, emailcode.Signup); found {
		t.Fatal("token still present after Consume")
	}
}

func TestVerifyDoesNotDeleteAndAcceptsSpacedCode(t *testing.T) {
	ctx := context.Background()
	pool, s, _ := setup(t)
	code := issue(t, s, pool, emailcode.Reset, "")
	spaced := code[:3] + " " + code[3:]
	tok, err := s.Verify(ctx, email, emailcode.Reset, spaced)
	if err != nil {
		t.Fatal(err)
	}
	if tok.PendingPasswordHash != "" {
		t.Fatalf("PendingPasswordHash = %q, want empty for a NULL column", tok.PendingPasswordHash)
	}
	if _, found := attempts(t, pool, emailcode.Reset); !found {
		t.Fatal("Verify deleted the token; only Consume may")
	}
}

func TestFourWrongThenRight(t *testing.T) {
	ctx := context.Background()
	pool, s, _ := setup(t)
	code := issue(t, s, pool, emailcode.Signup, "")
	for i := 0; i < 4; i++ {
		if _, err := s.Verify(ctx, email, emailcode.Signup, wrong(code)); !errors.Is(err, emailcode.ErrInvalid) {
			t.Fatalf("wrong attempt %d = %v, want ErrInvalid", i+1, err)
		}
	}
	if n, _ := attempts(t, pool, emailcode.Signup); n != 4 {
		t.Fatalf("attempts = %d, want 4", n)
	}
	if _, err := s.Verify(ctx, email, emailcode.Signup, code); err != nil {
		t.Fatalf("right code after 4 wrong: %v", err)
	}
}

func TestFifthWrongBurnsToken(t *testing.T) {
	ctx := context.Background()
	pool, s, _ := setup(t)
	code := issue(t, s, pool, emailcode.Signup, "")
	for i := 0; i < 4; i++ {
		if _, err := s.Verify(ctx, email, emailcode.Signup, wrong(code)); !errors.Is(err, emailcode.ErrInvalid) {
			t.Fatalf("wrong attempt %d = %v, want ErrInvalid", i+1, err)
		}
	}
	_, err := s.Verify(ctx, email, emailcode.Signup, wrong(code))
	if !errors.Is(err, emailcode.ErrBurned) || !errors.Is(err, emailcode.ErrExpired) {
		t.Fatalf("burning 5th wrong attempt = %v, want ErrBurned (an ErrExpired)", err)
	}
	if _, found := attempts(t, pool, emailcode.Signup); found {
		t.Fatal("token survived 5 wrong attempts")
	}
	// Only the burning attempt reports the burn; later ones find no token.
	_, err = s.Verify(ctx, email, emailcode.Signup, code)
	if !errors.Is(err, emailcode.ErrExpired) || errors.Is(err, emailcode.ErrBurned) {
		t.Fatalf("right code after burn = %v, want plain ErrExpired", err)
	}
}

func TestMalformedCodeCountsAsWrongAttempt(t *testing.T) {
	ctx := context.Background()
	pool, s, _ := setup(t)
	issue(t, s, pool, emailcode.Signup, "")
	if _, err := s.Verify(ctx, email, emailcode.Signup, "12ab"); !errors.Is(err, emailcode.ErrInvalid) {
		t.Fatalf("malformed code = %v, want ErrInvalid", err)
	}
	if n, _ := attempts(t, pool, emailcode.Signup); n != 1 {
		t.Fatalf("attempts = %d, want 1", n)
	}
}

func TestMissingTokenIsExpired(t *testing.T) {
	_, s, _ := setup(t)
	if _, err := s.Verify(context.Background(), email, emailcode.Delete, "123456"); !errors.Is(err, emailcode.ErrExpired) {
		t.Fatalf("no token = %v, want ErrExpired", err)
	}
}

func TestExpiryAtFifteenMinutes(t *testing.T) {
	ctx := context.Background()
	pool, s, clk := setup(t)
	code := issue(t, s, pool, emailcode.Signup, "")

	clk.t = clk.t.Add(15*time.Minute - time.Second)
	if _, err := s.Verify(ctx, email, emailcode.Signup, code); err != nil {
		t.Fatalf("at 14m59s: %v", err)
	}
	clk.t = clk.t.Add(time.Second)
	if _, err := s.Verify(ctx, email, emailcode.Signup, code); !errors.Is(err, emailcode.ErrExpired) {
		t.Fatalf("at 15m: %v, want ErrExpired", err)
	}
}

func TestReissueInvalidatesOldCode(t *testing.T) {
	ctx := context.Background()
	pool, s, _ := setup(t)
	old := issue(t, s, pool, emailcode.Signup, "old-pending")
	// Burn some attempts first: a reissue resets them.
	_, _ = s.Verify(ctx, email, emailcode.Signup, wrong(old))
	fresh := issue(t, s, pool, emailcode.Signup, "new-pending")
	if n, _ := attempts(t, pool, emailcode.Signup); n != 0 {
		t.Fatalf("attempts after reissue = %d, want 0", n)
	}
	if old != fresh {
		if _, err := s.Verify(ctx, email, emailcode.Signup, old); !errors.Is(err, emailcode.ErrInvalid) {
			t.Fatalf("old code after reissue = %v, want ErrInvalid", err)
		}
	}
	tok, err := s.Verify(ctx, email, emailcode.Signup, fresh)
	if err != nil {
		t.Fatal(err)
	}
	if tok.PendingPasswordHash != "new-pending" {
		t.Fatalf("PendingPasswordHash = %q, want new-pending", tok.PendingPasswordHash)
	}
}

func TestPurposesAreIndependent(t *testing.T) {
	ctx := context.Background()
	pool, s, _ := setup(t)
	signup := issue(t, s, pool, emailcode.Signup, "")
	reset := issue(t, s, pool, emailcode.Reset, "")
	if signup != reset {
		if _, err := s.Verify(ctx, email, emailcode.Reset, signup); !errors.Is(err, emailcode.ErrInvalid) {
			t.Fatalf("signup code on reset = %v, want ErrInvalid", err)
		}
	}
	if _, err := s.Verify(ctx, email, emailcode.Signup, signup); err != nil {
		t.Fatal(err)
	}
}

func TestSecondConsumeIsExpired(t *testing.T) {
	ctx := context.Background()
	pool, s, _ := setup(t)
	code := issue(t, s, pool, emailcode.Signup, "")
	tok, err := s.Verify(ctx, email, emailcode.Signup, code)
	if err != nil {
		t.Fatal(err)
	}
	if err := s.Consume(ctx, pool, tok); err != nil {
		t.Fatal(err)
	}
	if err := s.Consume(ctx, pool, tok); !errors.Is(err, emailcode.ErrExpired) {
		t.Fatalf("second Consume = %v, want ErrExpired", err)
	}
}

func TestConsumeAfterReissueFails(t *testing.T) {
	ctx := context.Background()
	pool, s, _ := setup(t)
	code := issue(t, s, pool, emailcode.Signup, "")
	tok, err := s.Verify(ctx, email, emailcode.Signup, code)
	if err != nil {
		t.Fatal(err)
	}
	issue(t, s, pool, emailcode.Signup, "") // a new request lands between Verify and Consume
	if err := s.Consume(ctx, pool, tok); !errors.Is(err, emailcode.ErrExpired) {
		t.Fatalf("Consume of a replaced token = %v, want ErrExpired", err)
	}
}

func TestIssueAndConsumeUseTheCallersTransaction(t *testing.T) {
	ctx := context.Background()
	pool, s, _ := setup(t)

	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.Issue(ctx, tx, email, emailcode.Signup, ""); err != nil {
		t.Fatal(err)
	}
	if err := tx.Rollback(ctx); err != nil {
		t.Fatal(err)
	}
	if _, found := attempts(t, pool, emailcode.Signup); found {
		t.Fatal("Issue in a rolled-back transaction left a token behind")
	}

	code := issue(t, s, pool, emailcode.Signup, "")
	tok, err := s.Verify(ctx, email, emailcode.Signup, code)
	if err != nil {
		t.Fatal(err)
	}
	tx, err = pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if err := s.Consume(ctx, tx, tok); err != nil {
		t.Fatal(err)
	}
	if err := tx.Rollback(ctx); err != nil {
		t.Fatal(err)
	}
	if _, found := attempts(t, pool, emailcode.Signup); !found {
		t.Fatal("rolled-back Consume deleted the token")
	}
}

// Review Focus 3: a wrong attempt must survive the failure of the caller's own transaction.
func TestWrongAttemptSurvivesCallerRollback(t *testing.T) {
	ctx := context.Background()
	pool, s, _ := setup(t)
	code := issue(t, s, pool, emailcode.Signup, "")

	callerTx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	// The caller's transaction has done work of its own before it verifies.
	if _, err := q.New(callerTx).GetUserByEmail(ctx, email); err == nil {
		t.Fatal("unexpected user")
	}
	if _, err := s.Verify(ctx, email, emailcode.Signup, wrong(code)); !errors.Is(err, emailcode.ErrInvalid) {
		t.Fatalf("Verify = %v, want ErrInvalid", err)
	}
	if err := callerTx.Rollback(ctx); err != nil {
		t.Fatal(err)
	}
	if n, found := attempts(t, pool, emailcode.Signup); !found || n != 1 {
		t.Fatalf("after caller rollback: attempts=%d found=%v, want 1 and true", n, found)
	}
}

// The fifth wrong attempt deletes the token even if the caller's transaction is rolled back.
func TestBurnSurvivesCallerRollback(t *testing.T) {
	ctx := context.Background()
	pool, s, _ := setup(t)
	code := issue(t, s, pool, emailcode.Signup, "")
	for i := 0; i < 5; i++ {
		callerTx, err := pool.Begin(ctx)
		if err != nil {
			t.Fatal(err)
		}
		_, _ = s.Verify(ctx, email, emailcode.Signup, wrong(code))
		if err := callerTx.Rollback(ctx); err != nil {
			t.Fatal(err)
		}
	}
	if _, found := attempts(t, pool, emailcode.Signup); found {
		t.Fatal("token survived 5 wrong attempts made inside rolled-back caller transactions")
	}
}

func TestDiscard(t *testing.T) {
	ctx := context.Background()
	pool, s, _ := setup(t)
	issue(t, s, pool, emailcode.Delete, "")
	if err := s.Discard(ctx, email, emailcode.Delete); err != nil {
		t.Fatal(err)
	}
	if _, found := attempts(t, pool, emailcode.Delete); found {
		t.Fatal("token present after Discard")
	}
	if err := s.Discard(ctx, email, emailcode.Delete); err != nil {
		t.Fatalf("Discard of a missing token = %v, want nil", err)
	}
}

func TestConcurrentWrongAttemptsAreAllCounted(t *testing.T) {
	ctx := context.Background()
	pool, s, _ := setup(t)
	code := issue(t, s, pool, emailcode.Signup, "")
	done := make(chan error, 3)
	for i := 0; i < 3; i++ {
		go func() {
			_, err := s.Verify(ctx, email, emailcode.Signup, wrong(code))
			done <- err
		}()
	}
	for i := 0; i < 3; i++ {
		if err := <-done; !errors.Is(err, emailcode.ErrInvalid) {
			t.Fatalf("concurrent wrong attempt = %v, want ErrInvalid", err)
		}
	}
	if n, _ := attempts(t, pool, emailcode.Signup); n != 3 {
		t.Fatalf("attempts = %d, want 3 (row lock serializes verifiers)", n)
	}
}
