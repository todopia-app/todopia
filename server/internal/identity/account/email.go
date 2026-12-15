package account

import (
	"context"
	"errors"
	"fmt"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"todopia/server/internal/identity/attribution"
	"todopia/server/internal/identity/emailcode"
	"todopia/server/internal/identity/password"
	"todopia/server/internal/platform/db/q"
)

// SignUp starts an email sign-up (spec §2.1). For a free email it stores a signup code with
// the password hash and mails the code; for a taken one it stores a code the same way but
// mails an "account exists" notice without it. Both answer nil and leave a token, so neither
// the response, a mail failure nor a later wrong-code verify reveals which (a guessed code for
// a taken email answers ErrAccountExists). No account exists until VerifySignUp.
func (s *Service) SignUp(ctx context.Context, email, pw string) error {
	e, err := normalizeEmail(email)
	if err != nil {
		return err
	}
	if err := password.Check(pw); err != nil {
		return err
	}
	if err := s.spendCodeEmail(e, emailcode.Signup); err != nil {
		return err
	}
	// Hash in both cases, so timing does not tell a taken email from a free one.
	hash, err := password.Hash(ctx, pw)
	if err != nil {
		s.d.Limits.Refund(codeEmailChecks(e)...)
		return err
	}
	_, err = q.New(s.d.Pool).GetUserByEmail(ctx, e)
	switch {
	case err == nil:
		return s.issueAndSend(ctx, e, emailcode.Signup, hash, existsMail)
	case noRows(err):
		return s.issueAndSend(ctx, e, emailcode.Signup, hash, signupMail)
	default:
		s.d.Limits.Refund(codeEmailChecks(e)...)
		return fmt.Errorf("account: look up email: %w", err)
	}
}

// issueAndSend issues a code for (email, p) and mails t, rendered with it. A notice template
// (existsMail, noAccountMail) does not show the code, so it is never mailed: its token only
// makes a wrong guess answer as for a real code. The caller has already spent the code-email
// budget; every failure refunds it, and a failed send also discards the code.
func (s *Service) issueAndSend(ctx context.Context, email string, p emailcode.Purpose, pendingHash string, t mailTemplate) error {
	code, err := s.d.Codes.Issue(ctx, s.d.Pool, email, p, pendingHash)
	if err != nil {
		s.d.Limits.Refund(codeEmailChecks(email)...)
		return err
	}
	m, err := t.render(email, codeData(code, siteOf(s.d.PublicOrigin)))
	if err != nil {
		s.discard(ctx, email, p)
		s.d.Limits.Refund(codeEmailChecks(email)...)
		return err
	}
	return s.send(ctx, m, p)
}

// VerifySignUp confirms a sign-up code: it creates the user with the pending password, the
// personal workspace and a session in one transaction and deletes the token. A user who
// appeared meanwhile (another sign-up or OAuth) is ErrAccountExists.
// t is the touch the sign-up arrived with (funnel analytics spec §5.1), stored on the new account.
func (s *Service) VerifySignUp(ctx context.Context, email, code string, t attribution.Touch, opts ...SignUpOption) (Result, error) {
	e, err := normalizeEmail(email)
	if err != nil {
		return Result{}, err
	}
	c, err := parseCode(code)
	if err != nil {
		return Result{}, err
	}
	// Verify runs (and commits attempts in) its own transaction; none of ours may be open
	// while it locks the token row.
	tok, err := s.verifyCode(ctx, e, emailcode.Signup, c)
	if err != nil {
		return Result{}, err
	}
	if tok.PendingPasswordHash == "" {
		return Result{}, errors.New("account: signup token without a password")
	}
	var res Result
	exists := false
	err = s.inTx(ctx, func(tx pgx.Tx) error {
		// Consume first: a concurrent verify of the same code blocks on the row and then
		// finds it gone (ErrExpired).
		if err := s.d.Codes.Consume(ctx, tx, tok); err != nil {
			return err
		}
		if _, err := q.New(tx).GetUserByEmail(ctx, e); err == nil {
			exists = true // commit the consumption: the code is spent either way
			return nil
		} else if !noRows(err) {
			return fmt.Errorf("account: look up email: %w", err)
		}
		me, err := s.createUser(ctx, tx, e, &tok.PendingPasswordHash, t, signUpSource(opts))
		if err != nil {
			return err
		}
		token, err := s.d.Sessions.CreateIn(ctx, tx, me.UserID)
		if err != nil {
			return err
		}
		res = Result{Me: me, Token: token, Created: true}
		return nil
	})
	if err != nil {
		return Result{}, err
	}
	if exists {
		return Result{}, ErrAccountExists
	}
	s.created(ctx, res.Me.UserID)
	return res, nil
}

// SignIn checks an email and password and starts a session (spec §2.2). An unknown email and
// an account without a password run one dummy verification, so all failures take as long and
// return ErrInvalidCredentials. Five failures per email in 15 minutes lock that email out
// (*RateLimitedError), even for the right password.
func (s *Service) SignIn(ctx context.Context, email, pw string) (Result, error) {
	e, err := normalizeEmail(email)
	if err != nil {
		return Result{}, err
	}
	guess, err := s.reserveGuess(e)
	if err != nil {
		return Result{}, err
	}
	u, err := q.New(s.d.Pool).GetUserByEmail(ctx, e)
	if err != nil && !noRows(err) {
		s.d.Limits.Refund(guess)
		return Result{}, fmt.Errorf("account: look up email: %w", err)
	}
	if err != nil || !u.PasswordHash.Valid {
		password.VerifyDummy(ctx, pw)
		return Result{}, ErrInvalidCredentials // the reserved token stays spent
	}
	ok, rehash, err := password.Verify(ctx, pw, u.PasswordHash.String)
	if err != nil || ok {
		s.d.Limits.Refund(guess) // only a wrong password counts as a failure
	}
	if err != nil {
		return Result{}, err
	}
	if !ok {
		return Result{}, ErrInvalidCredentials
	}
	userID := uuid.UUID(u.ID.Bytes)
	if rehash {
		s.upgradeHash(ctx, userID, pw)
	}
	me, err := loadMe(ctx, s.d.Pool, userID)
	if err != nil {
		return Result{}, err
	}
	token, err := s.d.Sessions.CreateIn(ctx, s.d.Pool, userID)
	if err != nil {
		return Result{}, err
	}
	return Result{Me: me, Token: token}, nil
}

// upgradeHash re-hashes pw with the current parameters. Failing is not fatal: the old hash
// still verifies, and the next sign-in tries again.
func (s *Service) upgradeHash(ctx context.Context, userID uuid.UUID, pw string) {
	hash, err := password.Hash(ctx, pw)
	if err == nil {
		err = q.New(s.d.Pool).SetUserPassword(ctx, q.SetUserPasswordParams{
			ID: pgUUID(userID), PasswordHash: pgtype.Text{String: hash, Valid: true},
		})
	}
	if err != nil {
		s.d.Log.ErrorContext(ctx, "account: rehash password", "user_id", userID, "err", err)
	}
}

// RequestReset mails a password-reset code if an account has this email, and a "no account
// uses this address" notice otherwise (spec §2.3). Both issue a reset token (the notice does
// not show its code; ConfirmReset answers ErrExpired for it) and go through the same send
// path, budget and burned-code cap, so neither the response, its timing, a mail failure, a
// rate limit nor a later wrong-code confirm reveals whether the account exists.
func (s *Service) RequestReset(ctx context.Context, email string) error {
	e, err := normalizeEmail(email)
	if err != nil {
		return err
	}
	if err := s.spendCodeEmail(e, emailcode.Reset); err != nil {
		return err
	}
	_, err = q.New(s.d.Pool).GetUserByEmail(ctx, e)
	switch {
	case err == nil:
		return s.issueAndSend(ctx, e, emailcode.Reset, "", resetMail)
	case noRows(err):
		return s.issueAndSend(ctx, e, emailcode.Reset, "", noAccountMail)
	default:
		s.d.Limits.Refund(codeEmailChecks(e)...)
		return fmt.Errorf("account: look up email: %w", err)
	}
}

// ConfirmReset sets a new password with a reset code, deletes every session of the user,
// closes their sockets and starts a new session. It also gives an OAuth-only account its
// first password: proving the email is enough.
func (s *Service) ConfirmReset(ctx context.Context, email, code, pw string) (Result, error) {
	e, err := normalizeEmail(email)
	if err != nil {
		return Result{}, err
	}
	if err := password.Check(pw); err != nil {
		return Result{}, err
	}
	c, err := parseCode(code)
	if err != nil {
		return Result{}, err
	}
	tok, err := s.verifyCode(ctx, e, emailcode.Reset, c)
	if err != nil {
		return Result{}, err
	}
	hash, err := password.Hash(ctx, pw)
	if err != nil {
		return Result{}, err
	}
	var res Result
	err = s.inTx(ctx, func(tx pgx.Tx) error {
		if err := s.d.Codes.Consume(ctx, tx, tok); err != nil {
			return err
		}
		qs := q.New(tx)
		u, err := qs.GetUserByEmail(ctx, e)
		if noRows(err) {
			return emailcode.ErrExpired // the account was deleted after the code was sent
		}
		if err != nil {
			return fmt.Errorf("account: look up email: %w", err)
		}
		userID := uuid.UUID(u.ID.Bytes)
		if err := qs.SetUserPassword(ctx, q.SetUserPasswordParams{ID: u.ID, PasswordHash: pgtype.Text{String: hash, Valid: true}}); err != nil {
			return fmt.Errorf("account: set password: %w", err)
		}
		if err := s.d.Sessions.RevokeAll(ctx, tx, userID, nil); err != nil {
			return err
		}
		if err := s.d.Grants.RevokeAll(ctx, tx, userID); err != nil {
			return err
		}
		token, err := s.d.Sessions.CreateIn(ctx, tx, userID)
		if err != nil {
			return err
		}
		me, err := loadMe(ctx, tx, userID)
		if err != nil {
			return err
		}
		res = Result{Me: me, Token: token}
		return nil
	})
	if err != nil {
		return Result{}, err
	}
	// After commit: a socket registered meanwhile is caught by its own session re-check.
	// The new session has no socket yet, so closing all of the user's is right.
	s.d.Sockets.CloseSessions(res.Me.UserID, nil)
	return res, nil
}
