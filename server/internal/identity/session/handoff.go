package session

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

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

// DecodeChallenge decodes a PKCE S256 code_challenge (RFC 7636 §4.2): base64url without padding of a
// sha256, so exactly 43 characters decoding to 32 bytes. ok is false for anything else.
func DecodeChallenge(challenge string) ([]byte, bool) {
	if !wellFormed(challenge) {
		return nil, false
	}
	b, err := base64.RawURLEncoding.Strict().DecodeString(challenge)
	if err != nil || len(b) != sha256.Size {
		return nil, false
	}
	return b, true
}

// verifierOK reports whether v is a PKCE code_verifier of RFC 7636 §4.1: 43 to 128 characters of
// [A-Za-z0-9-._~].
func verifierOK(v string) bool {
	if len(v) < 43 || len(v) > 128 {
		return false
	}
	for i := 0; i < len(v); i++ {
		c := v[i]
		unreserved := c >= 'A' && c <= 'Z' || c >= 'a' && c <= 'z' || c >= '0' && c <= '9' || c == '-' || c == '.' || c == '_' || c == '~'
		if !unreserved {
			return false
		}
	}
	return true
}

// CreateHandoffIn stores a single-use handoff for userID bound to challenge (the decoded S256 challenge,
// see DecodeChallenge) on db, valid for HandoffTTL, and returns its raw code (32 random bytes,
// base64url; only its sha256 is stored).
func (s *Store) CreateHandoffIn(ctx context.Context, db q.DBTX, userID uuid.UUID, challenge []byte) (string, error) {
	if len(challenge) != sha256.Size {
		return "", fmt.Errorf("handoff: challenge must be %d bytes", sha256.Size)
	}
	raw := make([]byte, 32)
	if _, err := rand.Read(raw); err != nil {
		return "", fmt.Errorf("handoff code: %w", err)
	}
	code := base64.RawURLEncoding.EncodeToString(raw)
	err := q.New(db).CreateAuthHandoff(ctx, q.CreateAuthHandoffParams{
		CodeHash:  hashToken(code),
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
	if !wellFormed(code) {
		return uuid.Nil, ErrHandoffInvalid
	}
	row, err := q.New(db).TakeAuthHandoff(ctx, hashToken(code))
	if errors.Is(err, pgx.ErrNoRows) {
		return uuid.Nil, ErrHandoffInvalid
	}
	if err != nil {
		return uuid.Nil, fmt.Errorf("take handoff: %w", err)
	}
	if !row.ExpiresAt.Time.After(s.now()) {
		return uuid.Nil, ErrHandoffExpired
	}
	sum := sha256.Sum256([]byte(verifier))
	if !verifierOK(verifier) || subtle.ConstantTimeCompare(sum[:], row.Challenge) != 1 {
		return uuid.Nil, ErrHandoffInvalid
	}
	return uuid.UUID(row.UserID.Bytes), nil
}
