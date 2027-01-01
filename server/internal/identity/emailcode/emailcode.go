// Package emailcode issues and verifies the 6-digit one-time codes emailed for sign-up,
// password reset, account deletion and a sign-in without a password.
//
// A code lives 15 minutes, five wrong attempts burn it, and a new request replaces it. Only
// sha256(salt || code) is stored.
//
// Verify runs its own transaction on the pool, never the caller's: a wrong attempt (and the
// burn at the fifth) must be committed even when the caller's flow goes on to fail and roll
// back. Verify does not delete a correct token; the caller's transaction calls Consume, whose
// match on code_hash makes a concurrent double-verify or an intervening reissue fail.
package emailcode

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"errors"
	"fmt"
	"math/big"
	"time"
	"unicode"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"

	"todopia/server/internal/platform/db/q"
)

// Purpose says what a code is for; a code is only valid for the purpose it was issued for.
type Purpose string

const (
	Signup Purpose = "signup"
	Reset  Purpose = "reset"
	Delete Purpose = "delete"
	// SignIn is a sign-in by the code alone (ADR 0111).
	SignIn Purpose = "signin"
)

const (
	// Lifetime is how long a code is valid.
	Lifetime = 15 * time.Minute
	// MaxAttempts is the number of wrong attempts that burn a code.
	MaxAttempts = 5

	saltLen = 16
)

var (
	// ErrInvalid means the code was wrong and attempts remain. The fifth wrong attempt burns
	// the token and returns ErrBurned instead.
	ErrInvalid = errors.New("invalid code")
	// ErrExpired means there is no usable token: missing, expired, burned, replaced or
	// already consumed. The client offers "send a new code".
	ErrExpired = errors.New("code expired")
	// ErrBurned is returned only by the attempt that burns the token (the fifth wrong one).
	// It wraps ErrExpired, so errors.Is(err, ErrExpired) holds and clients see code_expired;
	// callers match it to count burns (spec §3.4). Later attempts get plain ErrExpired.
	ErrBurned = fmt.Errorf("code burned: %w", ErrExpired)
)

// Token is a verified code, handed to Consume.
type Token struct {
	Email               string
	Purpose             Purpose
	CodeHash            []byte
	PendingPasswordHash string // signup only; empty when none
}

// Store issues and verifies codes.
type Store struct {
	pool *pgxpool.Pool
	now  func() time.Time
}

// New returns a Store; now supplies the clock for all expiry decisions.
func New(pool *pgxpool.Pool, now func() time.Time) *Store {
	return &Store{pool: pool, now: now}
}

// Issue creates a code for (email, p), replacing any previous one, and returns the plain
// code to email. pendingHash is the signup password hash ("" for none). The write goes
// through db, so it commits or rolls back with the caller's transaction.
func (s *Store) Issue(ctx context.Context, db q.DBTX, email string, p Purpose, pendingHash string) (string, error) {
	code, err := newCode()
	if err != nil {
		return "", err
	}
	salt := make([]byte, saltLen)
	if _, err := rand.Read(salt); err != nil {
		return "", fmt.Errorf("emailcode: salt: %w", err)
	}
	now := s.now()
	err = q.New(db).UpsertEmailToken(ctx, q.UpsertEmailTokenParams{
		Email:               email,
		Purpose:             string(p),
		CodeHash:            hashCode(salt, code),
		Salt:                salt,
		SentAt:              pgtype.Timestamptz{Time: now, Valid: true},
		ExpiresAt:           pgtype.Timestamptz{Time: now.Add(Lifetime), Valid: true},
		PendingPasswordHash: pgtype.Text{String: pendingHash, Valid: pendingHash != ""},
	})
	if err != nil {
		return "", fmt.Errorf("emailcode: issue: %w", err)
	}
	return code, nil
}

// Verify checks code against the token for (email, p) in its own transaction on the pool.
// A wrong code increments the attempt counter and returns ErrInvalid, except the fifth wrong
// attempt, which deletes the token and returns ErrBurned (an ErrExpired); a missing or expired
// token returns ErrExpired. A correct code leaves the token
// in place and returns it for Consume.
func (s *Store) Verify(ctx context.Context, email string, p Purpose, code string) (Token, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return Token{}, fmt.Errorf("emailcode: begin: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	qs := q.New(tx)

	row, err := qs.GetEmailTokenForUpdate(ctx, q.GetEmailTokenForUpdateParams{Email: email, Purpose: string(p)})
	if errors.Is(err, pgx.ErrNoRows) {
		return Token{}, ErrExpired
	}
	if err != nil {
		return Token{}, fmt.Errorf("emailcode: load: %w", err)
	}
	if !s.now().Before(row.ExpiresAt.Time) {
		return Token{}, ErrExpired
	}

	// A malformed code normalizes to "", which never matches a 6-digit code: it fails like any wrong guess.
	norm, _ := Normalize(code)
	if subtle.ConstantTimeCompare(hashCode(row.Salt, norm), row.CodeHash) == 1 {
		return Token{
			Email:               row.Email,
			Purpose:             p,
			CodeHash:            row.CodeHash,
			PendingPasswordHash: row.PendingPasswordHash.String,
		}, nil
	}

	n, err := qs.IncEmailTokenAttempts(ctx, q.IncEmailTokenAttemptsParams{Email: email, Purpose: string(p)})
	if err != nil {
		return Token{}, fmt.Errorf("emailcode: count attempt: %w", err)
	}
	burned := n >= MaxAttempts
	if burned {
		if err := qs.DeleteEmailToken(ctx, q.DeleteEmailTokenParams{Email: email, Purpose: string(p)}); err != nil {
			return Token{}, fmt.Errorf("emailcode: burn: %w", err)
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return Token{}, fmt.Errorf("emailcode: commit: %w", err)
	}
	if burned {
		return Token{}, ErrBurned
	}
	return Token{}, ErrInvalid
}

// Consume deletes the verified token through db (the caller's transaction). It returns
// ErrExpired when no row matched: the token was already consumed, burned, or replaced by a
// newer code since Verify.
func (s *Store) Consume(ctx context.Context, db q.DBTX, t Token) error {
	n, err := q.New(db).ConsumeEmailToken(ctx, q.ConsumeEmailTokenParams{
		Email: t.Email, Purpose: string(t.Purpose), CodeHash: t.CodeHash,
	})
	if err != nil {
		return fmt.Errorf("emailcode: consume: %w", err)
	}
	if n == 0 {
		return ErrExpired
	}
	return nil
}

// Discard deletes the token for (email, p), if any. It is used when the email could not be
// sent, so a code the user never received does not block or count against anything.
func (s *Store) Discard(ctx context.Context, email string, p Purpose) error {
	if err := q.New(s.pool).DeleteEmailToken(ctx, q.DeleteEmailTokenParams{Email: email, Purpose: string(p)}); err != nil {
		return fmt.Errorf("emailcode: discard: %w", err)
	}
	return nil
}

const codeLen = 6

// Normalize strips all whitespace from code ("123 456" is how emails show it) and reports
// whether the rest is exactly 6 ASCII digits.
func Normalize(code string) (string, bool) {
	out := make([]byte, 0, codeLen)
	for _, r := range code {
		if unicode.IsSpace(r) {
			continue
		}
		if r < '0' || r > '9' || len(out) == codeLen {
			return "", false
		}
		out = append(out, byte(r))
	}
	if len(out) != codeLen {
		return "", false
	}
	return string(out), true
}

var codeSpace = big.NewInt(1_000_000)

// newCode returns a uniformly random code in 000000..999999.
func newCode() (string, error) {
	n, err := rand.Int(rand.Reader, codeSpace)
	if err != nil {
		return "", fmt.Errorf("emailcode: random code: %w", err)
	}
	return fmt.Sprintf("%06d", n.Int64()), nil
}

func hashCode(salt []byte, code string) []byte {
	h := sha256.New()
	h.Write(salt)
	h.Write([]byte(code))
	return h.Sum(nil)
}
