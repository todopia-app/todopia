package session

import (
	"context"
	"errors"
	"fmt"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"

	"todopia/server/internal/identity/secret"
	"todopia/server/internal/platform/db/q"
)

// sharedSession is one account's fixed session.
type sharedSession struct {
	user  uuid.UUID
	token string
	hash  []byte
}

// Share gives userID, the dev account (ADR 0087), one fixed session, token: the same in every dev stand's database, so
// one tp_session cookie serves every localhost port. Call it before the server serves, and only with
// config.Config.DevAccount's token: the config refuses one in production and on a public origin.
//
// It stores the session (only its hash, as for any), renewed when it is there, and deletes the account's other
// sessions, so a replaced token stops working. From then on every sign-in of the account returns token, and signing
// out (RevokeHash) keeps the row: the browser drops its cookie, which every port shares, and the next sign-in on any
// stand serves them all again. RevokeAll deletes the row as any other, until the account's next sign-in on this stand
// or the server's next start.
func (s *Store) Share(ctx context.Context, userID uuid.UUID, token string) error {
	if !secret.WellFormed(token) {
		return errors.New("share session: malformed token")
	}
	s.shared = &sharedSession{user: userID, token: token, hash: secret.Hash(token)}
	if err := s.putShared(ctx, s.db); err != nil {
		return err
	}
	return s.RevokeAll(ctx, s.db, userID, s.shared.hash)
}

// putShared stores the shared session, or renews it.
func (s *Store) putShared(ctx context.Context, db q.DBTX) error {
	now := s.now()
	if err := q.New(db).ShareSession(ctx, q.ShareSessionParams{
		TokenHash: s.shared.hash, UserID: pgtype.UUID{Bytes: s.shared.user, Valid: true}, LastSeenAt: ts(now), ExpiresAt: ts(now.Add(TTL)),
	}); err != nil {
		return fmt.Errorf("share session: %w", err)
	}
	return nil
}
