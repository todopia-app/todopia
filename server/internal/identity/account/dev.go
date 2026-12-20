package account

import (
	"context"
	"fmt"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"todopia/server/internal/identity/attribution"
	"todopia/server/internal/identity/password"
	"todopia/server/internal/platform/db/q"
)

// EnsureDev makes sure the dev account (ADR 0087) exists with this password and reports whether this call created it:
// a new one is created as a sign-up creates it (the workspace, the Inbox and the settings in one transaction), without
// the e-mail code and without Deps.Created (it is no sign-up to count); an existing one gets pw back when it has
// another. cmd/server calls it at start, only with config.Config.DevAccount.
func (s *Service) EnsureDev(ctx context.Context, email, pw string) (me Me, created bool, err error) {
	e, err := normalizeEmail(email)
	if err != nil {
		return Me{}, false, err
	}
	u, err := q.New(s.d.Pool).GetUserByEmail(ctx, e)
	if err != nil && !noRows(err) {
		return Me{}, false, fmt.Errorf("account: look up email: %w", err)
	}
	exists := err == nil
	if exists && u.PasswordHash.Valid {
		ok, _, err := password.Verify(ctx, pw, u.PasswordHash.String)
		if err != nil {
			return Me{}, false, err
		}
		if ok {
			me, err = loadMe(ctx, s.d.Pool, uuid.UUID(u.ID.Bytes))
			return me, false, err
		}
	}
	hash, err := password.Hash(ctx, pw)
	if err != nil {
		return Me{}, false, err
	}
	if exists {
		if err := q.New(s.d.Pool).SetUserPassword(ctx, q.SetUserPasswordParams{ID: u.ID, PasswordHash: pgtype.Text{String: hash, Valid: true}}); err != nil {
			return Me{}, false, fmt.Errorf("account: set password: %w", err)
		}
		me, err = loadMe(ctx, s.d.Pool, uuid.UUID(u.ID.Bytes))
		return me, false, err
	}
	err = s.inTx(ctx, func(tx pgx.Tx) error {
		me, err = s.createUser(ctx, tx, e, &hash, attribution.Touch{}, "")
		return err
	})
	return me, err == nil, err
}
