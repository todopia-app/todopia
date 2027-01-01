package account

import (
	"context"
	"fmt"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"todopia/server/internal/identity/emailcode"
	"todopia/server/internal/identity/password"
	"todopia/server/internal/identity/session"
	"todopia/server/internal/platform/db/q"
)

// ChangePassword replaces the password of cur's user (spec §2.5). The account must have a
// password (ErrNoPassword: use reset) and current must match it (ErrInvalidCredentials;
// wrong guesses spend the per-email sign-in-failure budget, *RateLimitedError when empty).
// Every other session is deleted and its sockets closed; cur stays signed in. Assistant connections are revoked too.
func (s *Service) ChangePassword(ctx context.Context, cur session.Info, current, pw string) error {
	if err := password.Check(pw); err != nil {
		return err
	}
	u, err := q.New(s.d.Pool).GetUserByID(ctx, pgUUID(cur.UserID))
	if err != nil {
		return fmt.Errorf("account: load user: %w", err)
	}
	if !u.PasswordHash.Valid {
		return ErrNoPassword
	}
	// The sign-in failure budget also bounds guesses of current, so a stolen session cannot
	// brute-force the password.
	guess, err := s.reserveGuess(u.Email)
	if err != nil {
		return err
	}
	ok, _, err := password.Verify(ctx, current, u.PasswordHash.String)
	if err != nil || ok {
		s.d.Limits.Refund(guess)
	}
	if err != nil {
		return err
	}
	if !ok {
		return ErrInvalidCredentials
	}
	hash, err := password.Hash(ctx, pw)
	if err != nil {
		return err
	}
	err = s.inTx(ctx, func(tx pgx.Tx) error {
		if err := q.New(tx).SetUserPassword(ctx, q.SetUserPasswordParams{ID: u.ID, PasswordHash: pgtype.Text{String: hash, Valid: true}}); err != nil {
			return fmt.Errorf("account: set password: %w", err)
		}
		if err := s.d.Sessions.RevokeAll(ctx, tx, cur.UserID, cur.TokenHash); err != nil {
			return err
		}
		return s.d.Grants.RevokeAll(ctx, tx, cur.UserID)
	})
	if err != nil {
		return err
	}
	s.d.Sockets.CloseSessions(cur.UserID, cur.TokenHash)
	return nil
}

// SignOut deletes the current session and closes its sockets.
func (s *Service) SignOut(ctx context.Context, cur session.Info) error {
	if err := s.d.Sessions.RevokeHash(ctx, s.d.Pool, cur.TokenHash); err != nil {
		return err
	}
	s.d.Sockets.CloseSession(cur.TokenHash)
	return nil
}

// SignOutAll deletes every session of the user and closes all their sockets.
func (s *Service) SignOutAll(ctx context.Context, userID uuid.UUID) error {
	err := s.inTx(ctx, func(tx pgx.Tx) error {
		if err := s.d.Sessions.RevokeAll(ctx, tx, userID, nil); err != nil {
			return err
		}
		return s.d.Grants.RevokeAll(ctx, tx, userID)
	})
	if err != nil {
		return err
	}
	s.d.Sockets.CloseSessions(userID, nil)
	return nil
}

// RequestDelete mails the user a code that confirms deleting the account.
func (s *Service) RequestDelete(ctx context.Context, userID uuid.UUID) error {
	u, err := q.New(s.d.Pool).GetUserByID(ctx, pgUUID(userID))
	if err != nil {
		return fmt.Errorf("account: load user: %w", err)
	}
	if err := s.spendCodeEmail(u.Email, emailcode.Delete); err != nil {
		return err
	}
	return s.issueAndSend(ctx, u.Email, emailcode.Delete, "", deleteMail)
}

// ConfirmDelete deletes the account with a delete code (spec §2.6): in one transaction it
// locks every workspace the user owns (the lock sync apply takes, so no push interleaves),
// deletes their contents and the workspaces, then the user's identities, email tokens,
// sessions and the user. After commit it closes all the user's sockets.
func (s *Service) ConfirmDelete(ctx context.Context, userID uuid.UUID, code string) error {
	c, err := parseCode(code)
	if err != nil {
		return err
	}
	u, err := q.New(s.d.Pool).GetUserByID(ctx, pgUUID(userID))
	if err != nil {
		return fmt.Errorf("account: load user: %w", err)
	}
	tok, err := s.verifyCode(ctx, u.Email, emailcode.Delete, c)
	if err != nil {
		return err
	}
	err = s.inTx(ctx, func(tx pgx.Tx) error {
		if err := s.d.Codes.Consume(ctx, tx, tok); err != nil {
			return err
		}
		return deleteAccount(ctx, q.New(tx), u.ID, u.Email)
	})
	if err != nil {
		return err
	}
	s.d.Sockets.CloseSessions(userID, nil)
	return nil
}

// deleteAccount runs the spec §2.6 deletion set, in dependency order, in the caller's
// transaction. Until sharing exists every workspace has exactly one member, its owner; when
// sharing arrives, shared workspaces must be transferred or left instead.
func deleteAccount(ctx context.Context, qs *q.Queries, user pgtype.UUID, email string) error {
	owned, err := qs.LockOwnedWorkspaces(ctx, user)
	if err != nil {
		return fmt.Errorf("account: lock workspaces: %w", err)
	}
	// The connected calendars' refresh tokens are revoked at the provider after the commit by the
	// calendars loop (ADR 0045): identity never imports calendars, the outbox carries them.
	revoke, err := qs.EnqueueUserCalendarRevocations(ctx, user)
	if err != nil {
		return fmt.Errorf("account: enqueue calendar revocations: %w", err)
	}
	if revoke > 0 {
		if err := qs.NotifyCalendarJobs(ctx); err != nil { // delivered on commit
			return fmt.Errorf("account: notify calendar jobs: %w", err)
		}
	}
	// The billed Paddle subscriptions are cancelled at Paddle after the commit by billing's cancel loop (identity never
	// imports billing): the outbox carries them, and their rows go with the account below.
	if _, err := qs.EnqueueUserSubscriptionCancels(ctx, user); err != nil {
		return fmt.Errorf("account: enqueue subscription cancels: %w", err)
	}
	for _, ws := range owned {
		// The workspace's objects (M5d A10): the outbox is drained by cmd/server after the commit.
		// identity never imports platform/blob; the prefix is the account prefix of spec A9.
		if err := qs.EnqueueWorkspaceBlobDeletion(ctx, "ws/"+uuid.UUID(ws.Bytes).String()+"/"); err != nil {
			return fmt.Errorf("account: enqueue blob deletion: %w", err)
		}
		for _, step := range []struct {
			name string
			del  func(context.Context, pgtype.UUID) error
		}{
			{"changes", qs.DeleteWorkspaceChanges},
			{"applied mutations", qs.DeleteWorkspaceAppliedMutations},
			{"task tags", qs.DeleteWorkspaceTaskTags},
			{"attachment refs", qs.DeleteWorkspaceAttachmentRefs},
			{"attachments", qs.DeleteWorkspaceAttachments},
			{"external events", qs.DeleteWorkspaceExternalEvents},
			{"external calendars", qs.DeleteWorkspaceExternalCalendars},
			{"calendar accounts", qs.DeleteWorkspaceCalendarAccounts},
			{"tasks", qs.DeleteWorkspaceTasks},
			{"goal check-ins", qs.DeleteWorkspaceGoalCheckins},
			{"goals", qs.DeleteWorkspaceGoals},
			{"life records", qs.DeleteWorkspaceLifeRecords},
			{"life photos", qs.DeleteWorkspaceLifePhotos},
			{"tags", qs.DeleteWorkspaceTags},
			{"lists", qs.DeleteWorkspaceLists},
			{"members", qs.DeleteWorkspaceMembers},
			{"workspace", qs.DeleteWorkspace},
		} {
			if err := step.del(ctx, ws); err != nil {
				return fmt.Errorf("account: delete %s: %w", step.name, err)
			}
		}
	}
	if len(owned) > 0 {
		if err := qs.NotifyBlobDeletion(ctx); err != nil { // delivered on commit
			return fmt.Errorf("account: notify blob deletion: %w", err)
		}
	}
	for _, step := range []struct {
		name string
		del  func() error
	}{
		{"identities", func() error { return qs.DeleteUserIdentities(ctx, user) }},
		{"email tokens", func() error { return qs.DeleteEmailTokensByEmail(ctx, email) }},
		{"oauth handoffs", func() error { return qs.DeleteUserAuthHandoffs(ctx, user) }},
		{"sessions", func() error { return qs.DeleteUserSessions(ctx, user) }},
		{"user", func() error { return qs.DeleteUser(ctx, user) }},
	} {
		if err := step.del(); err != nil {
			return fmt.Errorf("account: delete %s: %w", step.name, err)
		}
	}
	return nil
}
