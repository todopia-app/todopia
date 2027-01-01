package account

import (
	"context"
	"errors"
	"fmt"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"todopia/server/internal/identity/attribution"
	"todopia/server/internal/identity/emailcode"
	"todopia/server/internal/platform/db/q"
)

// Sign-in by a code alone (ADR 0111): the one way in on a site without passwords, and a way in for its accounts on the
// other site. Who reads the address's mail is who the account is for, as with a password reset.

// RequestCode mails a sign-in code to email. It neither looks the address up nor says whether it has an account: the code
// and the mail are the same either way.
func (s *Service) RequestCode(ctx context.Context, email string) error {
	e, err := normalizeEmail(email)
	if err != nil {
		return err
	}
	if err := s.spendCodeEmail(e, emailcode.SignIn); err != nil {
		return err
	}
	return s.issueAndSend(ctx, e, emailcode.SignIn, "", signInMail)
}

// VerifyCode signs in with a code of RequestCode: the account with this address, or a new one without a password, made with
// its workspace and its session in the transaction that spends the code. t and opts are a new account's only.
func (s *Service) VerifyCode(ctx context.Context, email, code string, t attribution.Touch, opts ...SignUpOption) (Result, error) {
	e, err := normalizeEmail(email)
	if err != nil {
		return Result{}, err
	}
	c, err := parseCode(code)
	if err != nil {
		return Result{}, err
	}
	tok, err := s.verifyCode(ctx, e, emailcode.SignIn, c)
	if err != nil {
		return Result{}, err
	}
	// Twice at most: another sign-up may take the address between the lookup and the insert (as for OAuth).
	var res Result
	err = s.inTxRetryOnce(ctx, func(tx pgx.Tx) error {
		res = Result{}
		if err := s.d.Codes.Consume(ctx, tx, tok); err != nil {
			return err
		}
		var me Me
		switch u, err := q.New(tx).GetUserByEmail(ctx, e); {
		case err == nil:
			if me, err = loadMe(ctx, tx, uuid.UUID(u.ID.Bytes)); err != nil {
				return err
			}
		case noRows(err):
			me, err = s.createUser(ctx, tx, e, nil, t, signUpSource(opts))
			if errors.Is(err, ErrAccountExists) {
				return errRaceLost // somebody took the address since the lookup: the second run finds them
			}
			if err != nil {
				return err
			}
			res.Created = true
		default:
			return fmt.Errorf("account: look up email: %w", err)
		}
		token, err := s.d.Sessions.CreateIn(ctx, tx, me.UserID)
		if err != nil {
			return err
		}
		res.Me, res.Token = me, token
		return nil
	})
	if err != nil {
		return Result{}, err
	}
	if res.Created {
		s.created(ctx, res.Me.UserID)
	}
	return res, nil
}
