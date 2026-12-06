// Package session implements sessions: opaque random tokens whose sha256
// hashes are stored server-side, with sliding expiry, carried by the tp_session
// cookie (web) or an Authorization: Bearer header (native clients, ADR 0044).
package session

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"

	"todopia/server/internal/platform/db/q"
)

// CookieName is the session cookie's name.
const CookieName = "tp_session"

// TTL is how long a session lives after its last refresh.
const TTL = 90 * 24 * time.Hour

// touchEvery is the minimum age of last_seen_at before Resolve refreshes it.
const touchEvery = time.Hour

// Store persists sessions.
type Store struct {
	db  q.DBTX
	q   *q.Queries
	now func() time.Time
	// Log, when non-nil, receives non-fatal errors (e.g. a failed touch).
	Log *slog.Logger
}

// tokenLen is the length of a base64url-encoded 32-byte token.
const tokenLen = 43

func wellFormed(token string) bool {
	if len(token) != tokenLen {
		return false
	}
	for i := 0; i < len(token); i++ {
		c := token[i]
		isAlpha := c >= 'A' && c <= 'Z' || c >= 'a' && c <= 'z' || c >= '0' && c <= '9' || c == '-' || c == '_'
		if !isAlpha {
			return false
		}
	}
	return true
}

// NewStore returns a Store; now supplies the clock for all expiry decisions.
func NewStore(pool *pgxpool.Pool, now func() time.Time) *Store {
	return &Store{db: pool, q: q.New(pool), now: now}
}

func hashToken(token string) []byte {
	h := sha256.Sum256([]byte(token))
	return h[:]
}

func ts(t time.Time) pgtype.Timestamptz { return pgtype.Timestamptz{Time: t, Valid: true} }

// Create starts a session for userID and returns the raw token (never stored).
func (s *Store) Create(ctx context.Context, userID uuid.UUID) (string, error) {
	return s.CreateIn(ctx, s.db, userID)
}

// CreateIn is Create on db (the pool or the caller's transaction), so the
// session commits together with the caller's other writes.
func (s *Store) CreateIn(ctx context.Context, db q.DBTX, userID uuid.UUID) (string, error) {
	raw := make([]byte, 32)
	if _, err := rand.Read(raw); err != nil {
		return "", fmt.Errorf("session token: %w", err)
	}
	token := base64.RawURLEncoding.EncodeToString(raw)
	_, err := q.New(db).CreateSession(ctx, q.CreateSessionParams{
		TokenHash: hashToken(token),
		UserID:    pgtype.UUID{Bytes: userID, Valid: true},
		ExpiresAt: ts(s.now().Add(TTL)),
	})
	if err != nil {
		return "", fmt.Errorf("create session: %w", err)
	}
	return token, nil
}

// Resolve maps a token to its user. It slides expiry: when last_seen_at is
// older than touchEvery it extends expires_at to now+TTL and reports
// refreshed=true so the caller can re-issue the cookie.
func (s *Store) Resolve(ctx context.Context, token string) (userID uuid.UUID, refreshed, ok bool, err error) {
	if !wellFormed(token) {
		return uuid.Nil, false, false, nil
	}
	hash := hashToken(token)
	row, err := s.q.GetSession(ctx, hash)
	if errors.Is(err, pgx.ErrNoRows) {
		return uuid.Nil, false, false, nil
	}
	if err != nil {
		return uuid.Nil, false, false, fmt.Errorf("get session: %w", err)
	}
	now := s.now()
	if !row.ExpiresAt.Time.After(now) {
		return uuid.Nil, false, false, nil
	}
	if now.Sub(row.LastSeenAt.Time) > touchEvery {
		err := s.q.TouchSession(ctx, q.TouchSessionParams{TokenHash: hash, LastSeenAt: ts(now), ExpiresAt: ts(now.Add(TTL))})
		if err != nil {
			// A failed touch must not log the user out.
			if s.Log != nil {
				s.Log.ErrorContext(ctx, "touch session", "err", err)
			}
		} else {
			refreshed = true
		}
	}
	return uuid.UUID(row.UserID.Bytes), refreshed, true, nil
}

// Revoke deletes the session for token; unknown tokens are not an error.
func (s *Store) Revoke(ctx context.Context, token string) error {
	if err := s.q.DeleteSession(ctx, hashToken(token)); err != nil {
		return fmt.Errorf("delete session: %w", err)
	}
	return nil
}

// RevokeHash deletes the session whose token hashes to hash (see Info); an
// unknown hash is not an error.
func (s *Store) RevokeHash(ctx context.Context, db q.DBTX, hash []byte) error {
	if err := q.New(db).DeleteSession(ctx, hash); err != nil {
		return fmt.Errorf("delete session: %w", err)
	}
	return nil
}

// RevokeAll deletes every session of userID except the one whose token hashes
// to except; a nil except deletes them all. The user's pending OAuth handoffs
// (sessions not yet minted) go too.
func (s *Store) RevokeAll(ctx context.Context, db q.DBTX, userID uuid.UUID, except []byte) error {
	uid := pgtype.UUID{Bytes: userID, Valid: true}
	if err := q.New(db).DeleteUserAuthHandoffs(ctx, uid); err != nil {
		return fmt.Errorf("delete user handoffs: %w", err)
	}
	var err error
	if except == nil {
		err = q.New(db).DeleteUserSessions(ctx, uid)
	} else {
		err = q.New(db).DeleteUserSessionsExcept(ctx, q.DeleteUserSessionsExceptParams{UserID: uid, TokenHash: except})
	}
	if err != nil {
		return fmt.Errorf("delete user sessions: %w", err)
	}
	return nil
}

// Exists reports whether an unexpired session row with this token hash exists.
// It neither touches nor slides the session.
func (s *Store) Exists(ctx context.Context, hash []byte) (bool, error) {
	ok, err := s.q.SessionExists(ctx, q.SessionExistsParams{TokenHash: hash, ExpiresAt: ts(s.now())})
	if err != nil {
		return false, fmt.Errorf("session exists: %w", err)
	}
	return ok, nil
}

// Cookie builds the session cookie for token.
func Cookie(token string, secure bool) *http.Cookie {
	return &http.Cookie{
		Name:     CookieName,
		Value:    token,
		Path:     "/",
		MaxAge:   int(TTL / time.Second),
		HttpOnly: true,
		Secure:   secure,
		SameSite: http.SameSiteLaxMode,
	}
}

// ClearCookie builds a cookie that deletes the session cookie (same name, path
// and attributes, MaxAge -1).
func ClearCookie(secure bool) *http.Cookie {
	c := Cookie("", secure)
	c.MaxAge = -1
	return c
}
