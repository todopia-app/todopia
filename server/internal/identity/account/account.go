// Package account implements the account flows of spec M1b §2 (email sign-up, sign-in,
// password reset, account management and deletion) on top of identity/session,
// identity/password and identity/emailcode. It owns the transactions; after every committed
// revocation it closes the affected sockets through the injected Sockets.
package account

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/mail"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"

	"todopia/server/internal/identity/attribution"
	"todopia/server/internal/identity/emailcode"
	"todopia/server/internal/identity/session"
	dbq "todopia/server/internal/platform/db/q"
	pmail "todopia/server/internal/platform/mail"
	"todopia/server/internal/platform/ratelimit"
	"todopia/server/internal/platform/site"
)

// Sockets closes live sync sockets; the sync hub implements it. Calls happen only after the
// revocation they follow has committed.
type Sockets interface {
	CloseSessions(userID uuid.UUID, keep []byte) int
	CloseSession(tokenHash []byte) int
}

// Deps are the Service's collaborators.
type Deps struct {
	Pool     *pgxpool.Pool
	Sessions *session.Store
	// Grants disconnects the account's assistants (identity/grant's Store): everything that revokes every
	// session revokes them too, in the same transaction.
	Grants interface {
		RevokeAll(ctx context.Context, db dbq.DBTX, user uuid.UUID) error
	}
	Codes   *emailcode.Store
	Mail    pmail.Sender
	Limits  *ratelimit.Limiter
	Sockets Sockets
	// CreateWorkspace creates the personal workspace (with its Inbox) inside the account's
	// transaction; cmd/server wires the sync engine's CreatePersonalWorkspaceTx. identity may
	// not import sync, hence a func value.
	CreateWorkspace func(ctx context.Context, tx pgx.Tx, userID uuid.UUID) (uuid.UUID, error)
	// Created, when set, is told after the commit that a flow created the account userID, with the
	// flow's context (funnel analytics: cmd/server wires growth/funnel's SignedUp). It must not block.
	Created func(ctx context.Context, userID uuid.UUID)
	// Site is the site whose requests this service serves (ADR 0111): its name, sender and host are in the emails, and a
	// new account remembers it. The zero value is todopia at todopia.app.
	Site site.Site
	Log  *slog.Logger
}

// Me describes the signed-in account (spec §5.2).
type Me struct {
	UserID      uuid.UUID
	Email       string
	HasPassword bool
	Providers   []string // linked OAuth providers, sorted; never nil
	WorkspaceID uuid.UUID
	// StorageQuotaOverride is app_user.storage_quota_bytes (worker storage-quota); 0 = none: api/authapi
	// fills in the server's quota for EntitlementPlan.
	StorageQuotaOverride int64
	// EntitlementPlan is the account's entitlement plan ("trial", "pro_monthly", …; "" = no row yet;
	// "chill" once the full version of an account with Chill has ended, ADR 0110), read only for the quota (billing spec §5.3); identity gives it no meaning.
	EntitlementPlan string
}

// Result is a successful sign-in: the account and the raw session token for the cookie.
type Result struct {
	Me    Me
	Token string
	// Created is true when this call created the account (a sign-up, or an OAuth sign-in by a new person).
	Created bool
}

var (
	ErrInvalidEmail       = errors.New("invalid email")
	ErrInvalidCredentials = errors.New("invalid credentials")
	ErrAccountExists      = errors.New("account exists")
	ErrNoPassword         = errors.New("no password")
	ErrLastMethod         = errors.New("last sign-in method")
	ErrIdentityTaken      = errors.New("identity linked to another account")
	ErrMailFailed         = errors.New("mail could not be sent")
)

// RateLimitedError means a per-email limit was hit; retry after RetryAfter. Match it with
// errors.As.
type RateLimitedError struct{ RetryAfter time.Duration }

func (e *RateLimitedError) Error() string {
	return fmt.Sprintf("rate limited; retry after %v", e.RetryAfter)
}

// Per-email limits of spec §3.4. Per-IP limits belong to the HTTP handlers.
var (
	codeEmailsPerMinute = ratelimit.Rule{Name: "account.code-email.minute", Burst: 1, Per: time.Minute}
	codeEmailsPerHour   = ratelimit.Rule{Name: "account.code-email.hour", Burst: 5, Per: time.Hour}
	signInFailures      = ratelimit.Rule{Name: "account.signin-failure", Burst: 5, Per: 15 * time.Minute}
	// codeBurns caps burned codes (5 wrong attempts each) per email and purpose, so a slow
	// brute force gets at most 15 guesses a day (spec §3.4, ruling R30).
	codeBurns = ratelimit.Rule{Name: "account.code-burn", Burst: 3, Per: 24 * time.Hour}
)

// Service runs the account flows.
type Service struct {
	d Deps
}

// New returns a Service. A nil Log uses slog.Default().
func New(d Deps) *Service {
	if d.Log == nil {
		d.Log = slog.Default()
	}
	if d.Site.Key == "" {
		d.Site = site.NewTodopia(d.Site.Origin)
	}
	return &Service{d: d}
}

// maxEmailLen is the longest address accepted (bytes), per RFC 5321's path limit.
const maxEmailLen = 254

// normalizeEmail trims email and accepts it only when net/mail parses it to exactly itself
// (a bare address, no display name or angle brackets) and it is at most 254 bytes. It returns
// the lowercased address: the one form used for storage, mail, rate-limit keys and log
// hashes (OAuth emails are lowercased too; the citext columns compare case-insensitively).
func normalizeEmail(email string) (string, error) {
	e := strings.TrimSpace(email)
	if e == "" || len(e) > maxEmailLen {
		return "", ErrInvalidEmail
	}
	a, err := mail.ParseAddress(e)
	if err != nil || a.Name != "" || a.Address != e {
		return "", ErrInvalidEmail
	}
	return strings.ToLower(e), nil
}

// emailHash is how logs name an email: the first 8 hex chars of sha256(lowercased email).
func emailHash(email string) string {
	h := sha256.Sum256([]byte(strings.ToLower(email)))
	return hex.EncodeToString(h[:4])
}

func pgUUID(u uuid.UUID) pgtype.UUID { return pgtype.UUID{Bytes: u, Valid: true} }

// Me returns the account of userID.
func (s *Service) Me(ctx context.Context, userID uuid.UUID) (Me, error) {
	return loadMe(ctx, s.d.Pool, userID)
}

// loadMe reads the account through db (the pool or the caller's transaction).
func loadMe(ctx context.Context, db dbq.DBTX, userID uuid.UUID) (Me, error) {
	qs := dbq.New(db)
	u, err := qs.GetUserByID(ctx, pgUUID(userID))
	if err != nil {
		return Me{}, fmt.Errorf("account: load user: %w", err)
	}
	providers, err := qs.ListIdentityProviders(ctx, u.ID)
	if err != nil {
		return Me{}, fmt.Errorf("account: load identities: %w", err)
	}
	if providers == nil {
		providers = []string{}
	}
	ws, err := qs.GetPersonalWorkspaceForUser(ctx, u.ID)
	if err != nil {
		return Me{}, fmt.Errorf("account: load workspace: %w", err)
	}
	var plan string
	switch p, err := qs.EntitlementPlanAt(ctx, dbq.EntitlementPlanAtParams{ID: u.ID, Now: pgtype.Timestamptz{Time: time.Now(), Valid: true}}); {
	case err == nil:
		plan = p
	case !errors.Is(err, pgx.ErrNoRows):
		return Me{}, fmt.Errorf("account: load entitlement: %w", err)
	}
	return Me{
		UserID:      userID,
		Email:       u.Email,
		HasPassword: u.PasswordHash.Valid,
		Providers:   providers,
		WorkspaceID: uuid.UUID(ws.ID.Bytes),
		// Valid only when set; the schema's CHECK keeps a set value positive.
		StorageQuotaOverride: u.StorageQuotaBytes.Int64,
		EntitlementPlan:      plan,
	}, nil
}

// MaxSourceRunes caps the sign-up source (app_user.signup_source, billing spec §5.9).
const MaxSourceRunes = 200

// NormalizeSource trims the optional "How did you hear about us?" answer and caps it at
// MaxSourceRunes runes, dropping invalid UTF-8 and NUL; empty means none.
func NormalizeSource(s string) string {
	// Postgres refuses invalid UTF-8 and NUL in text; an optional field must not fail a sign-up.
	s = strings.TrimSpace(strings.ReplaceAll(strings.ToValidUTF8(s, ""), "\x00", ""))
	if r := []rune(s); len(r) > MaxSourceRunes {
		s = strings.TrimSpace(string(r[:MaxSourceRunes]))
	}
	return s
}

func sourceText(s string) pgtype.Text {
	s = NormalizeSource(s)
	return pgtype.Text{String: s, Valid: s != ""}
}

// SignUpOption carries optional sign-up data that only a new account stores; an existing account
// signing in never has anything changed.
type SignUpOption func(*signUpOptions)

type signUpOptions struct{ source string }

// WithSource sets the "How did you hear about us?" answer stored with a new account.
func WithSource(source string) SignUpOption {
	return func(o *signUpOptions) { o.source = source }
}

func signUpSource(opts []SignUpOption) string {
	var o signUpOptions
	for _, f := range opts {
		f(&o)
	}
	return o.source
}

// createUser inserts an app_user (passwordHash nil: OAuth-only) and its personal workspace in
// tx. A user with this email already existing (the unique key) is ErrAccountExists; the
// transaction is then aborted and must be rolled back.
func (s *Service) createUser(ctx context.Context, tx pgx.Tx, email string, passwordHash *string, t attribution.Touch, source string) (Me, error) {
	id := uuid.New()
	hash := pgtype.Text{}
	if passwordHash != nil {
		hash = pgtype.Text{String: *passwordHash, Valid: true}
	}
	var utm []byte
	if !t.Empty() {
		var err error
		if utm, err = json.Marshal(t); err != nil {
			return Me{}, fmt.Errorf("account: encode touch: %w", err)
		}
	}
	u, err := dbq.New(tx).CreateUserWithPassword(ctx, dbq.CreateUserWithPasswordParams{
		ID: pgUUID(id), Email: email, PasswordHash: hash, SignupChannel: t.Channel(), SignupUtm: utm, SignupSource: sourceText(source), Site: string(s.d.Site.Key),
	})
	if isUniqueViolation(err) {
		return Me{}, ErrAccountExists
	}
	if err != nil {
		return Me{}, fmt.Errorf("account: create user: %w", err)
	}
	ws, err := s.d.CreateWorkspace(ctx, tx, id)
	if err != nil {
		return Me{}, fmt.Errorf("account: create workspace: %w", err)
	}
	return Me{UserID: id, Email: u.Email, HasPassword: passwordHash != nil, Providers: []string{}, WorkspaceID: ws}, nil
}

// created tells Deps.Created, after the commit, that userID was just created.
func (s *Service) created(ctx context.Context, userID uuid.UUID) {
	if s.d.Created != nil {
		s.d.Created(ctx, userID)
	}
}

// inTx runs fn in a transaction on the pool and commits when it returns nil.
func (s *Service) inTx(ctx context.Context, fn func(tx pgx.Tx) error) error {
	tx, err := s.d.Pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("account: begin: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if err := fn(tx); err != nil {
		return err
	}
	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("account: commit: %w", err)
	}
	return nil
}

// codeEmailChecks are the per-email budget every code (or notice) email spends, keyed by the
// lowercased address.
func codeEmailChecks(email string) []ratelimit.Check {
	k := strings.ToLower(email)
	return []ratelimit.Check{{Rule: codeEmailsPerMinute, Key: k}, {Rule: codeEmailsPerHour, Key: k}}
}

// burnCheck is the burned-code cap of (email, p), keyed by purpose and lowercased address.
func burnCheck(email string, p emailcode.Purpose) ratelimit.Check {
	return ratelimit.Check{Rule: codeBurns, Key: string(p) + " " + strings.ToLower(email)}
}

// spendCodeEmail admits a code (or notice) email for (email, p): it refuses while the
// purpose's burned-code cap is exhausted, then takes one email from email's budget. Either
// refusal is a RateLimitedError. The cap is checked without spending; burns spend it
// (verifyCode).
func (s *Service) spendCodeEmail(email string, p emailcode.Purpose) error {
	if ok, wait := s.d.Limits.Has(burnCheck(email, p)); !ok {
		return &RateLimitedError{RetryAfter: wait}
	}
	if ok, wait := s.d.Limits.Allow(codeEmailChecks(email)...); !ok {
		return &RateLimitedError{RetryAfter: wait}
	}
	return nil
}

// verifyCode runs emailcode.Verify and counts a burn (the fifth wrong attempt) against the
// cap of (email, p). Callers see the error unchanged: a burn is an emailcode.ErrExpired.
func (s *Service) verifyCode(ctx context.Context, email string, p emailcode.Purpose, code string) (emailcode.Token, error) {
	tok, err := s.d.Codes.Verify(ctx, email, p, code)
	if errors.Is(err, emailcode.ErrBurned) {
		s.d.Limits.Allow(burnCheck(email, p))
	}
	return tok, err
}

// reserveGuess takes one token from email's sign-in-failure budget before a password is
// verified, or reports RateLimitedError. The caller refunds it unless the password was wrong.
// Reserving up front (rather than charging after a failure) keeps concurrent guesses for one
// email within the budget.
func (s *Service) reserveGuess(email string) (ratelimit.Check, error) {
	c := ratelimit.Check{Rule: signInFailures, Key: strings.ToLower(email)}
	if ok, wait := s.d.Limits.Allow(c); !ok {
		return c, &RateLimitedError{RetryAfter: wait}
	}
	return c, nil
}

// send delivers m. On failure it discards the token issued for purpose, refunds the
// code-email budget and returns ErrMailFailed, so an immediate retry works.
func (s *Service) send(ctx context.Context, m pmail.Message, purpose emailcode.Purpose) error {
	err := s.d.Mail.Send(ctx, m)
	if err == nil {
		return nil
	}
	s.d.Log.ErrorContext(ctx, "account: send mail", "email_hash", emailHash(m.To), "purpose", string(purpose), "err", err)
	s.discard(ctx, m.To, purpose)
	s.d.Limits.Refund(codeEmailChecks(m.To)...)
	return ErrMailFailed
}

// discard deletes a code whose email was never sent. It runs even when ctx was cancelled
// (a timed-out send is the usual cause). A failure only leaves a code nobody received, which
// expires on its own, so it is logged and not returned.
func (s *Service) discard(ctx context.Context, email string, p emailcode.Purpose) {
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
	defer cancel()
	if err := s.d.Codes.Discard(ctx, email, p); err != nil {
		s.d.Log.ErrorContext(ctx, "account: discard unsent code", "email_hash", emailHash(email), "err", err)
	}
}

// parseCode normalizes a typed code. A malformed one is not a guess: it returns
// emailcode.ErrInvalid without touching the token, so no attempt is spent.
func parseCode(code string) (string, error) {
	c, ok := emailcode.Normalize(code)
	if !ok {
		return "", emailcode.ErrInvalid
	}
	return c, nil
}

// noRows reports whether err is "no such row".
func noRows(err error) bool { return errors.Is(err, pgx.ErrNoRows) }
