package session

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"todopia/server/internal/identity/secret"
	"todopia/server/internal/platform/db/q"
)

// HandoffTTL is how long a native OAuth handoff code can be exchanged (ADR 0044).
const HandoffTTL = 60 * time.Second

var (
	// ErrHandoffInvalid is a handoff code that is malformed, unknown, already used, or whose
	// verifier does not match its challenge.
	ErrHandoffInvalid = errors.New("invalid handoff code")
	// ErrHandoffExpired is a handoff code older than HandoffTTL.
	ErrHandoffExpired = errors.New("handoff code expired")
)

// DecodeChallenge decodes a PKCE S256 code_challenge: it is secret.DecodeChallenge, kept here for the native OAuth
// start's callers.
func DecodeChallenge(challenge string) ([]byte, bool) { return secret.DecodeChallenge(challenge) }

// CreateHandoffIn stores a single-use handoff for userID bound to challenge (the decoded S256 challenge,
// see DecodeChallenge) on db, valid for HandoffTTL, and returns its raw code (32 random bytes,
// base64url; only its sha256 is stored).
func (s *Store) CreateHandoffIn(ctx context.Context, db q.DBTX, userID uuid.UUID, challenge []byte) (string, error) {
	if len(challenge) != sha256.Size {
		return "", fmt.Errorf("handoff: challenge must be %d bytes", sha256.Size)
	}
	code, err := secret.New()
	if err != nil {
		return "", fmt.Errorf("handoff code: %w", err)
	}
	err = q.New(db).CreateAuthHandoff(ctx, q.CreateAuthHandoffParams{
		CodeHash:  secret.Hash(code),
		UserID:    pgtype.UUID{Bytes: userID, Valid: true},
		Challenge: challenge,
		ExpiresAt: ts(s.now().Add(HandoffTTL)),
	})
	if err != nil {
		return "", fmt.Errorf("create handoff: %w", err)
	}
	return code, nil
}

// TakeHandoffIn consumes the handoff of code on db and returns its user when verifier matches the
// stored challenge (sha256(verifier) compared in constant time). The row is deleted on every
// outcome that reaches the database, so a code is tried once: the caller commits db even when this
// returns ErrHandoffInvalid or ErrHandoffExpired. A malformed code or verifier is ErrHandoffInvalid
// (a malformed code queries nothing).
func (s *Store) TakeHandoffIn(ctx context.Context, db q.DBTX, code, verifier string) (uuid.UUID, error) {
	if !secret.WellFormed(code) {
		return uuid.Nil, ErrHandoffInvalid
	}
	row, err := q.New(db).TakeAuthHandoff(ctx, secret.Hash(code))
	if errors.Is(err, pgx.ErrNoRows) {
		return uuid.Nil, ErrHandoffInvalid
	}
	if err != nil {
		return uuid.Nil, fmt.Errorf("take handoff: %w", err)
	}
	if !row.ExpiresAt.Time.After(s.now()) {
		return uuid.Nil, ErrHandoffExpired
	}
	if !secret.VerifierMatches(verifier, row.Challenge) {
		return uuid.Nil, ErrHandoffInvalid
	}
	return uuid.UUID(row.UserID.Bytes), nil
}
