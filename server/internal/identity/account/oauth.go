package account

import (
	"context"
	"errors"
	"fmt"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"

	"todopia/server/internal/identity/attribution"
	"todopia/server/internal/identity/oauth"
	"todopia/server/internal/identity/session"
	"todopia/server/internal/platform/db/q"
)

// ErrUnknownProvider means the provider name is not "google", "github" or "linkedin".
var ErrUnknownProvider = errors.New("unknown oauth provider")

// ErrInvalidClaims means the provider claims are unusable: an empty subject or an email that
// is not a valid address.
var ErrInvalidClaims = errors.New("invalid oauth claims")

// errRaceLost is internal: a unique key was taken by a concurrent transaction, so the whole
// resolution must run again (it then finds what the winner wrote).
var errRaceLost = errors.New("account: unique key taken by a concurrent transaction")

// providers are the names the oauth_identity CHECK constraint allows.
var providers = map[string]bool{"google": true, "github": true, "linkedin": true}

// checkProvider returns ErrUnknownProvider for anything but an exact provider name.
func checkProvider(provider string) error {
	if !providers[provider] {
		return ErrUnknownProvider
	}
	return nil
}

// checkClaims validates c and returns its normalized email. Claims come from a provider
// exchange that already required a verified email (oauth.Claims); only a well-formed subject
// and address are checked here.
func checkClaims(c oauth.Claims) (string, error) {
	if c.Subject == "" {
		return "", ErrInvalidClaims
	}
	email, err := normalizeEmail(c.Email)
	if err != nil {
		return "", ErrInvalidClaims
	}
	return email, nil
}

// isUniqueViolation reports whether err is a PostgreSQL unique-key violation.
func isUniqueViolation(err error) bool {
	var pgErr *pgconn.PgError
	return errors.As(err, &pgErr) && pgErr.Code == "23505"
}

// inTxRetryOnce runs fn like inTx. If fn reports errRaceLost it runs once more in a fresh
// transaction; losing the race twice is an error.
func (s *Service) inTxRetryOnce(ctx context.Context, fn func(tx pgx.Tx) error) error {
	err := s.inTx(ctx, fn)
	if errors.Is(err, errRaceLost) {
		err = s.inTx(ctx, fn)
		if errors.Is(err, errRaceLost) {
			return fmt.Errorf("account: oauth resolution lost the race twice: %w", err)
		}
	}
	return err
}

// linkIdentity inserts the (provider, subject) identity for user; a concurrent insert of the
// same identity is errRaceLost.
func linkIdentity(ctx context.Context, tx pgx.Tx, provider string, c oauth.Claims, email string, user uuid.UUID) error {
	_, err := q.New(tx).CreateIdentity(ctx, q.CreateIdentityParams{Provider: provider, Subject: c.Subject, UserID: pgUUID(user), Email: email})
	if isUniqueViolation(err) {
		return errRaceLost
	}
	if err != nil {
		return fmt.Errorf("account: create identity: %w", err)
	}
	return nil
}

// linkToUser links the (provider, subject) identity to user, who must be an existing account
// (R12: one identity per provider per user). It locks the user row first, so concurrent links
// for one user are serialized and the check below sees the winner's insert. The user already
// holding this subject is a no-op; holding another subject of the provider is ErrIdentityTaken.
func linkToUser(ctx context.Context, tx pgx.Tx, provider string, c oauth.Claims, email string, user pgtype.UUID) error {
	qs := q.New(tx)
	if _, err := qs.LockUser(ctx, user); err != nil {
		return fmt.Errorf("account: lock user: %w", err)
	}
	have, err := qs.GetUserProviderIdentity(ctx, q.GetUserProviderIdentityParams{UserID: user, Provider: provider})
	switch {
	case err == nil:
		if have.Subject == c.Subject {
			return nil
		}
		return ErrIdentityTaken
	case !noRows(err):
		return fmt.Errorf("account: look up user identity: %w", err)
	}
	return linkIdentity(ctx, tx, provider, c, email, uuid.UUID(user.Bytes))
}

// OAuthSignIn signs in with verified provider claims and starts a session (spec §2.4 step 3),
// all in one transaction:
//   - the identity (provider, subject) exists: its user;
//   - else a user with the verified email exists: the identity is linked to that user (or
//     ErrIdentityTaken when that user already has another identity of the provider);
//   - else a password-less user, its personal workspace and the identity are created.
//
// A concurrent transaction taking the same email or identity makes the whole resolution run
// once more, which then finds what the winner wrote. A sign-up code pending for the email is
// left alone: its VerifySignUp later answers ErrAccountExists.
func (s *Service) OAuthSignIn(ctx context.Context, provider string, c oauth.Claims, t attribution.Touch, opts ...SignUpOption) (Result, error) {
	var res Result
	created, err := s.oauthResolve(ctx, provider, c, t, signUpSource(opts), func(tx pgx.Tx, userID uuid.UUID) error {
		me, err := loadMe(ctx, tx, userID)
		if err != nil {
			return err
		}
		token, err := s.d.Sessions.CreateIn(ctx, tx, userID)
		if err != nil {
			return err
		}
		res = Result{Me: me, Token: token}
		return nil
	})
	if err != nil {
		return Result{}, err
	}
	res.Created = created
	return res, nil
}

// OAuthHandoff is OAuthSignIn of a native client (ADR 0044): the same resolution, in one
// transaction, ends in a single-use handoff bound to the app's PKCE challenge (32 bytes, see
// session.DecodeChallenge) instead of a session. It returns the handoff's raw code, which the app
// trades for a session with ExchangeHandoff.
func (s *Service) OAuthHandoff(ctx context.Context, provider string, c oauth.Claims, challenge []byte, t attribution.Touch, opts ...SignUpOption) (string, error) {
	var code string
	_, err := s.oauthResolve(ctx, provider, c, t, signUpSource(opts), func(tx pgx.Tx, userID uuid.UUID) error {
		var err error
		code, err = s.d.Sessions.CreateHandoffIn(ctx, tx, userID, challenge)
		return err
	})
	if err != nil {
		return "", err
	}
	return code, nil
}

// ExchangeHandoff consumes the handoff of code and, when verifier matches its challenge, starts a
// session (ADR 0044). The code is spent on every outcome past its format check: a wrong verifier
// or an expired code (session.ErrHandoffInvalid, session.ErrHandoffExpired) commits the deletion,
// so a stolen code gets one guess.
func (s *Service) ExchangeHandoff(ctx context.Context, code, verifier string) (Result, error) {
	var res Result
	var refused error
	err := s.inTx(ctx, func(tx pgx.Tx) error {
		userID, err := s.d.Sessions.TakeHandoffIn(ctx, tx, code, verifier)
		if errors.Is(err, session.ErrHandoffInvalid) || errors.Is(err, session.ErrHandoffExpired) {
			refused = err
			return nil // commit: the code is spent
		}
		if err != nil {
			return err
		}
		me, err := loadMe(ctx, tx, userID)
		if err != nil {
			return err
		}
		token, err := s.d.Sessions.CreateIn(ctx, tx, userID)
		if err != nil {
			return err
		}
		res = Result{Me: me, Token: token}
		return nil
	})
	if err != nil {
		return Result{}, err
	}
	if refused != nil {
		return Result{}, refused
	}
	return res, nil
}

// oauthResolve runs the resolution of OAuthSignIn (identity, else verified email, else a new
// user, who gets the touch t and the sign-up source) in one transaction and then done with the resolved user in the
// same transaction. created reports a new user; Deps.Created is told after the commit.
func (s *Service) oauthResolve(ctx context.Context, provider string, c oauth.Claims, t attribution.Touch, source string, done func(tx pgx.Tx, userID uuid.UUID) error) (created bool, err error) {
	if err := checkProvider(provider); err != nil {
		return false, err
	}
	email, err := checkClaims(c)
	if err != nil {
		return false, err
	}
	var userID uuid.UUID
	err = s.inTxRetryOnce(ctx, func(tx pgx.Tx) error {
		qs := q.New(tx)
		created = false // a retry starts over
		ident, err := qs.GetIdentity(ctx, q.GetIdentityParams{Provider: provider, Subject: c.Subject})
		switch {
		case err == nil:
			userID = uuid.UUID(ident.UserID.Bytes)
		case !noRows(err):
			return fmt.Errorf("account: look up identity: %w", err)
		default:
			u, err := qs.GetUserByEmail(ctx, email)
			switch {
			case err == nil:
				userID = uuid.UUID(u.ID.Bytes)
				if err := linkToUser(ctx, tx, provider, c, email, u.ID); err != nil {
					return err
				}
			case !noRows(err):
				return fmt.Errorf("account: look up email: %w", err)
			default:
				me, err := s.createUser(ctx, tx, email, nil, t, source)
				if errors.Is(err, ErrAccountExists) {
					return errRaceLost
				}
				if err != nil {
					return err
				}
				userID, created = me.UserID, true
				if err := linkIdentity(ctx, tx, provider, c, email, userID); err != nil {
					return err
				}
			}
		}
		return done(tx, userID)
	})
	if err != nil {
		return false, err
	}
	if created {
		s.created(ctx, userID)
	}
	return created, nil
}

// OAuthLink links a verified provider identity to userID (spec §2.4 link intent). An identity
// the user already owns is a no-op; one owned by another user, or a second identity of a
// provider the user already has (one per provider), is ErrIdentityTaken.
func (s *Service) OAuthLink(ctx context.Context, userID uuid.UUID, provider string, c oauth.Claims) error {
	if err := checkProvider(provider); err != nil {
		return err
	}
	email, err := checkClaims(c)
	if err != nil {
		return err
	}
	return s.inTxRetryOnce(ctx, func(tx pgx.Tx) error {
		ident, err := q.New(tx).GetIdentity(ctx, q.GetIdentityParams{Provider: provider, Subject: c.Subject})
		switch {
		case err == nil:
			if uuid.UUID(ident.UserID.Bytes) != userID {
				return ErrIdentityTaken
			}
			return nil
		case !noRows(err):
			return fmt.Errorf("account: look up identity: %w", err)
		}
		return linkToUser(ctx, tx, provider, c, email, pgUUID(userID))
	})
}

// Unlink removes userID's identity for provider (spec §2.5). It is refused with ErrLastMethod
// when the account would be left with no password and no identity. The user row is locked
// first, so two concurrent unlinks of the last two identities are serialized and the second
// sees the first's delete. Unlinking a provider that is not linked changes nothing.
func (s *Service) Unlink(ctx context.Context, userID uuid.UUID, provider string) error {
	if err := checkProvider(provider); err != nil {
		return err
	}
	return s.inTx(ctx, func(tx pgx.Tx) error {
		qs := q.New(tx)
		u, err := qs.LockUser(ctx, pgUUID(userID))
		if err != nil {
			return fmt.Errorf("account: lock user: %w", err)
		}
		n, err := qs.DeleteIdentity(ctx, q.DeleteIdentityParams{UserID: u.ID, Provider: provider})
		if err != nil {
			return fmt.Errorf("account: delete identity: %w", err)
		}
		if n == 0 || u.PasswordHash.Valid {
			return nil
		}
		left, err := qs.CountIdentities(ctx, u.ID)
		if err != nil {
			return fmt.Errorf("account: count identities: %w", err)
		}
		if left == 0 {
			return ErrLastMethod // rolls the delete back
		}
		return nil
	})
}
