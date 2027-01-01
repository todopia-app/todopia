//go:build integration

package account_test

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"os"
	"regexp"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"golang.org/x/crypto/argon2"

	"todopia/server/internal/identity/account"
	"todopia/server/internal/identity/attribution"
	"todopia/server/internal/identity/emailcode"
	"todopia/server/internal/identity/grant"
	"todopia/server/internal/identity/password"
	"todopia/server/internal/identity/session"
	"todopia/server/internal/platform/db/dbtest"
	"todopia/server/internal/platform/mail"
	"todopia/server/internal/platform/ratelimit"
)

func TestMain(m *testing.M) { os.Exit(dbtest.Main(m)) }

const pw = "correct horse battery"

// clock is a fake clock safe for concurrent reads.
type clock struct {
	mu sync.Mutex
	t  time.Time
}

func (c *clock) now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.t
}

func (c *clock) advance(d time.Duration) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.t = c.t.Add(d)
}

// mailbox captures sent mail; with fail set, Send fails and records nothing.
type mailbox struct {
	mu   sync.Mutex
	msgs []mail.Message
	fail bool
}

func (m *mailbox) Send(_ context.Context, msg mail.Message) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.fail {
		return errors.New("smtp down")
	}
	m.msgs = append(m.msgs, msg)
	return nil
}

func (m *mailbox) setFail(v bool) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.fail = v
}

func (m *mailbox) all() []mail.Message {
	m.mu.Lock()
	defer m.mu.Unlock()
	return append([]mail.Message(nil), m.msgs...)
}

func (m *mailbox) last(t *testing.T) mail.Message {
	t.Helper()
	all := m.all()
	if len(all) == 0 {
		t.Fatal("no mail sent")
	}
	return all[len(all)-1]
}

var codeRe = regexp.MustCompile(`(\d{3}) (\d{3})`)

// code extracts the code from the last mail, checking that subject and body agree.
func (m *mailbox) code(t *testing.T) string {
	t.Helper()
	msg := m.last(t)
	s := codeRe.FindStringSubmatch(msg.Subject)
	if s == nil {
		t.Fatalf("no code in subject %q", msg.Subject)
	}
	if !strings.Contains(msg.Text, s[0]) || !strings.Contains(msg.HTML, s[0]) {
		t.Fatalf("code %q missing from the text or HTML body", s[0])
	}
	return s[1] + s[2]
}

// sockets records the hub calls and the order in which they happened.
type sockets struct {
	mu    sync.Mutex
	calls []string
	pool  *pgxpool.Pool
	t     *testing.T
	// sessionsAtCall is the user's session count seen when CloseSessions ran: it proves the
	// revocation committed before sockets were closed.
	sessionsAtCall []int
}

func (s *sockets) CloseSessions(userID uuid.UUID, keep []byte) int {
	s.mu.Lock()
	defer s.mu.Unlock()
	k := "nil"
	if keep != nil {
		k = "keep"
	}
	s.calls = append(s.calls, "CloseSessions "+userID.String()+" "+k)
	var n int
	if err := s.pool.QueryRow(context.Background(), `SELECT count(*) FROM session WHERE user_id = $1`, userID).Scan(&n); err != nil {
		s.t.Errorf("sockets fake: count sessions: %v", err)
	}
	s.sessionsAtCall = append(s.sessionsAtCall, n)
	return 0
}

func (s *sockets) CloseSession(tokenHash []byte) int {
	s.mu.Lock()
	defer s.mu.Unlock()
	var n int
	if err := s.pool.QueryRow(context.Background(), `SELECT count(*) FROM session WHERE token_hash = $1`, tokenHash).Scan(&n); err != nil {
		s.t.Errorf("sockets fake: count session: %v", err)
	}
	s.calls = append(s.calls, "CloseSession")
	s.sessionsAtCall = append(s.sessionsAtCall, n)
	return 0
}

func (s *sockets) got() ([]string, []int) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return append([]string(nil), s.calls...), append([]int(nil), s.sessionsAtCall...)
}

// createWorkspace writes what the sync engine's CreatePersonalWorkspaceTx writes (workspace,
// owner member, Inbox, the owner's settings row, one change each). identity tests may not import sync (layering), so
// the real engine is wired in the api tests; this stands in for it.
func createWorkspace(ctx context.Context, tx pgx.Tx, userID uuid.UUID) (uuid.UUID, error) {
	ws, inbox, prefs := uuid.New(), uuid.New(), uuid.New()
	for _, st := range []struct {
		sql  string
		args []any
	}{
		{`INSERT INTO workspace (id, name, kind, owner_id) VALUES ($1, 'Personal', 'personal', $2)`, []any{ws, userID}},
		{`INSERT INTO member (workspace_id, user_id, role) VALUES ($1, $2, 'owner')`, []any{ws, userID}},
		{`INSERT INTO list (id, workspace_id, name, sort_key, kind) VALUES ($1, $2, 'Inbox', 'a', 'inbox')`, []any{inbox, ws}},
		{`INSERT INTO changes (workspace_id, sync_id, entity, entity_id, op) VALUES ($1, 1, 1, $2, 1)`, []any{ws, inbox}},
		{`INSERT INTO user_settings (id, workspace_id, user_id) VALUES ($1, $2, $3)`, []any{prefs, ws, userID}},
		{`INSERT INTO changes (workspace_id, sync_id, entity, entity_id, op) VALUES ($1, 2, 5, $2, 1)`, []any{ws, prefs}},
		{`UPDATE workspace SET last_sync_id = 2 WHERE id = $1`, []any{ws}},
	} {
		if _, err := tx.Exec(ctx, st.sql, st.args...); err != nil {
			return uuid.Nil, err
		}
	}
	return ws, nil
}

type env struct {
	ctx  context.Context
	pool *pgxpool.Pool
	svc  *account.Service
	mail *mailbox
	sock *sockets
	clk  *clock
	// grants is the assistants' grant store the Service revokes through.
	grants *grant.Store
	// created records Deps.Created's calls.
	created []uuid.UUID
}

func setup(t *testing.T) *env {
	t.Helper()
	pool := dbtest.Pool(t)
	clk := &clock{t: time.Date(2026, 3, 1, 12, 0, 0, 0, time.UTC)}
	e := &env{ctx: context.Background(), pool: pool, mail: &mailbox{}, sock: &sockets{pool: pool, t: t}, clk: clk, grants: grant.NewStore(pool, clk.now)}
	e.svc = account.New(account.Deps{
		Pool:            pool,
		Sessions:        session.NewStore(pool, clk.now),
		Grants:          e.grants,
		Codes:           emailcode.New(pool, clk.now),
		Mail:            e.mail,
		Limits:          ratelimit.New(clk.now),
		Sockets:         e.sock,
		CreateWorkspace: createWorkspace,
		Created:         func(_ context.Context, id uuid.UUID) { e.created = append(e.created, id) },
		Log:             slog.New(slog.NewTextHandler(io.Discard, nil)),
	})
	return e
}

func (e *env) count(t *testing.T, sql string, args ...any) int {
	t.Helper()
	var n int
	if err := e.pool.QueryRow(e.ctx, sql, args...).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

func hashOf(token string) []byte {
	h := sha256.Sum256([]byte(token))
	return h[:]
}

// signUp runs the whole email sign-up and returns the result. The clock moves past the
// per-email code-email limit so tests can chain flows.
func (e *env) signUp(t *testing.T, email string) account.Result {
	t.Helper()
	if err := e.svc.SignUp(e.ctx, email, pw); err != nil {
		t.Fatalf("SignUp: %v", err)
	}
	r, err := e.svc.VerifySignUp(e.ctx, email, e.mail.code(t), attribution.Touch{})
	if err != nil {
		t.Fatalf("VerifySignUp: %v", err)
	}
	e.clk.advance(time.Hour)
	return r
}

func wantRateLimited(t *testing.T, err error, max time.Duration) {
	t.Helper()
	var rl *account.RateLimitedError
	if !errors.As(err, &rl) {
		t.Fatalf("err = %v, want *RateLimitedError", err)
	}
	if rl.RetryAfter <= 0 || rl.RetryAfter > max {
		t.Fatalf("RetryAfter = %v, want in (0, %v]", rl.RetryAfter, max)
	}
}

func TestSignUpCreatesNothingBeforeVerify(t *testing.T) {
	t.Parallel()
	e := setup(t)
	if err := e.svc.SignUp(e.ctx, "ada@example.com", pw); err != nil {
		t.Fatal(err)
	}
	if n := e.count(t, `SELECT count(*) FROM app_user`); n != 0 {
		t.Fatalf("app_user rows before verify = %d", n)
	}
	msg := e.mail.last(t)
	if msg.To != "ada@example.com" || !strings.HasPrefix(msg.Subject, "Your todopia code: ") {
		t.Fatalf("mail = %q to %q", msg.Subject, msg.To)
	}
	code := e.mail.code(t)

	r, err := e.svc.VerifySignUp(e.ctx, "ada@example.com", code[:3]+" "+code[3:], attribution.Touch{})
	if err != nil {
		t.Fatal(err)
	}
	if r.Token == "" || r.Me.Email != "ada@example.com" || !r.Me.HasPassword || r.Me.Providers == nil || len(r.Me.Providers) != 0 {
		t.Fatalf("result = %+v", r)
	}
	if n := e.count(t, `SELECT count(*) FROM app_user WHERE id = $1 AND password_hash LIKE '$argon2id$%'`, r.Me.UserID); n != 1 {
		t.Fatal("user with password hash not created")
	}
	if n := e.count(t, `SELECT count(*) FROM workspace w JOIN member m ON m.workspace_id = w.id
		JOIN list l ON l.workspace_id = w.id AND l.kind = 'inbox'
		WHERE w.id = $1 AND w.kind = 'personal' AND m.user_id = $2`, r.Me.WorkspaceID, r.Me.UserID); n != 1 {
		t.Fatal("personal workspace with Inbox not created")
	}
	if n := e.count(t, `SELECT count(*) FROM session WHERE token_hash = $1 AND user_id = $2`, hashOf(r.Token), r.Me.UserID); n != 1 {
		t.Fatal("session not created")
	}
	if n := e.count(t, `SELECT count(*) FROM email_token`); n != 0 {
		t.Fatal("token not deleted")
	}
	me, err := e.svc.Me(e.ctx, r.Me.UserID)
	if err != nil || me.UserID != r.Me.UserID || me.WorkspaceID != r.Me.WorkspaceID || me.Email != r.Me.Email || !me.HasPassword {
		t.Fatalf("Me = %+v %v, want %+v", me, err, r.Me)
	}
}

func TestSignUpTakenEmailSendsNotice(t *testing.T) {
	t.Parallel()
	e := setup(t)
	e.signUp(t, "ada@example.com")
	before := len(e.mail.all())

	if err := e.svc.SignUp(e.ctx, "ADA@example.com", "another password"); err != nil {
		t.Fatalf("SignUp of a taken email = %v, want nil", err)
	}
	all := e.mail.all()
	if len(all) != before+1 {
		t.Fatalf("mails sent = %d, want 1", len(all)-before)
	}
	notice := all[len(all)-1]
	if notice.Subject != "You already have a todopia account" || codeRe.MatchString(notice.Text) || codeRe.MatchString(notice.HTML) {
		t.Fatalf("notice = %+v", notice)
	}
	// A token is issued (never mailed), so a wrong-code verify answers invalid_code exactly as
	// for a free email instead of code_expired.
	if n := e.count(t, `SELECT count(*) FROM email_token WHERE email = 'ada@example.com' AND purpose = 'signup' AND pending_password_hash IS NOT NULL`); n != 1 {
		t.Fatalf("signup tokens for the taken email = %d, want 1", n)
	}
	if _, err := e.svc.VerifySignUp(e.ctx, "ada@example.com", e.wrongCode(t, "ada@example.com", emailcode.Signup), attribution.Touch{}); !errors.Is(err, emailcode.ErrInvalid) {
		t.Fatalf("wrong code for a taken email = %v, want ErrInvalid", err)
	}
}

// wrongCode returns a well-formed code that does not match the stored token of (email, p),
// for tokens whose code was never mailed.
func (e *env) wrongCode(t *testing.T, email string, p emailcode.Purpose) string {
	t.Helper()
	var salt, hash []byte
	if err := e.pool.QueryRow(e.ctx, `SELECT salt, code_hash FROM email_token WHERE email = $1 AND purpose = $2`, email, string(p)).Scan(&salt, &hash); err != nil {
		t.Fatal(err)
	}
	for _, c := range []string{"000000", "000001"} {
		h := sha256.Sum256(append(append([]byte(nil), salt...), c...))
		if string(h[:]) != string(hash) {
			return c
		}
	}
	panic("unreachable")
}

func TestSignUpValidation(t *testing.T) {
	t.Parallel()
	e := setup(t)
	for _, bad := range []string{"", "ada", "Ada <ada@example.com>", "<ada@example.com>", "ada@example.com, bob@example.com",
		strings.Repeat("a", 243) + "@example.com"} {
		if err := e.svc.SignUp(e.ctx, bad, pw); !errors.Is(err, account.ErrInvalidEmail) {
			t.Errorf("SignUp(%q) = %v, want ErrInvalidEmail", bad, err)
		}
	}
	if err := e.svc.SignUp(e.ctx, "ada@example.com", "short"); !errors.Is(err, password.ErrWeak) {
		t.Errorf("weak password: %v", err)
	}
	if len(e.mail.all()) != 0 {
		t.Fatal("mail sent for an invalid request")
	}
}

// Review Focus 1: spelling at sign-up and sign-in reach the same account.
func TestEmailSpellingReachesSameAccount(t *testing.T) {
	t.Parallel()
	e := setup(t)
	r := e.signUp(t, " Bob@Example.COM ")
	got, err := e.svc.SignIn(e.ctx, "bob@example.com", pw)
	if err != nil {
		t.Fatal(err)
	}
	if got.Me.UserID != r.Me.UserID {
		t.Fatalf("sign-in reached user %v, want %v", got.Me.UserID, r.Me.UserID)
	}
	if e.mail.all()[0].To != "bob@example.com" {
		t.Fatalf("code mailed to %q", e.mail.all()[0].To)
	}
}

// Review Focus 3: two concurrent correct verifies create exactly one account.
func TestConcurrentVerifySignUp(t *testing.T) {
	t.Parallel()
	e := setup(t)
	if err := e.svc.SignUp(e.ctx, "ada@example.com", pw); err != nil {
		t.Fatal(err)
	}
	code := e.mail.code(t)
	var wg sync.WaitGroup
	errs := make([]error, 2)
	for i := range errs {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_, errs[i] = e.svc.VerifySignUp(e.ctx, "ada@example.com", code, attribution.Touch{})
		}()
	}
	wg.Wait()
	ok := 0
	for _, err := range errs {
		switch {
		case err == nil:
			ok++
		case errors.Is(err, emailcode.ErrExpired), errors.Is(err, account.ErrAccountExists):
		default:
			t.Fatalf("unexpected error: %v", err)
		}
	}
	if ok != 1 {
		t.Fatalf("successes = %d, want 1 (errs %v)", ok, errs)
	}
	if n := e.count(t, `SELECT count(*) FROM app_user`); n != 1 {
		t.Fatalf("app_user rows = %d", n)
	}
}

func TestVerifySignUpCodes(t *testing.T) {
	t.Parallel()
	e := setup(t)
	if err := e.svc.SignUp(e.ctx, "ada@example.com", pw); err != nil {
		t.Fatal(err)
	}
	code := e.mail.code(t)
	// A malformed code is not a guess: no attempt is spent (R7).
	if _, err := e.svc.VerifySignUp(e.ctx, "ada@example.com", "12345", attribution.Touch{}); !errors.Is(err, emailcode.ErrInvalid) {
		t.Fatalf("malformed code: %v", err)
	}
	if n := e.count(t, `SELECT attempts FROM email_token`); n != 0 {
		t.Fatalf("attempts after a malformed code = %d, want 0", n)
	}
	wrong := "000000"
	if code == wrong {
		wrong = "000001"
	}
	if _, err := e.svc.VerifySignUp(e.ctx, "ada@example.com", wrong, attribution.Touch{}); !errors.Is(err, emailcode.ErrInvalid) {
		t.Fatalf("wrong code: %v", err)
	}
	if n := e.count(t, `SELECT attempts FROM email_token`); n != 1 {
		t.Fatalf("attempts after a wrong code = %d, want 1", n)
	}
	if _, err := e.svc.VerifySignUp(e.ctx, "nobody@example.com", code, attribution.Touch{}); !errors.Is(err, emailcode.ErrExpired) {
		t.Fatalf("no token: %v", err)
	}
}

// A user created between SignUp and VerifySignUp (another sign-up or OAuth) wins.
func TestVerifySignUpAccountExists(t *testing.T) {
	t.Parallel()
	e := setup(t)
	if err := e.svc.SignUp(e.ctx, "ada@example.com", pw); err != nil {
		t.Fatal(err)
	}
	code := e.mail.code(t)
	if _, err := e.pool.Exec(e.ctx, `INSERT INTO app_user (id, email) VALUES ($1, 'Ada@Example.com')`, uuid.New()); err != nil {
		t.Fatal(err)
	}
	if _, err := e.svc.VerifySignUp(e.ctx, "ada@example.com", code, attribution.Touch{}); !errors.Is(err, account.ErrAccountExists) {
		t.Fatalf("err = %v, want ErrAccountExists", err)
	}
	if n := e.count(t, `SELECT count(*) FROM app_user`); n != 1 {
		t.Fatalf("app_user rows = %d", n)
	}
	if n := e.count(t, `SELECT count(*) FROM email_token`); n != 0 {
		t.Fatal("the spent signup token was kept")
	}
}

func TestSignIn(t *testing.T) {
	// Not parallel: password.VerifyCount counts the whole process.
	e := setup(t)
	r := e.signUp(t, "ada@example.com")
	got, err := e.svc.SignIn(e.ctx, "ada@example.com", pw)
	if err != nil {
		t.Fatal(err)
	}
	if got.Me.UserID != r.Me.UserID || got.Me.WorkspaceID != r.Me.WorkspaceID || got.Me.Email != r.Me.Email || !got.Me.HasPassword {
		t.Fatalf("Me = %+v, want %+v", got.Me, r.Me)
	}
	if got.Token == "" || got.Token == r.Token {
		t.Fatal("no new session token")
	}
	if n := e.count(t, `SELECT count(*) FROM session WHERE user_id = $1`, r.Me.UserID); n != 2 {
		t.Fatalf("sessions = %d, want 2", n)
	}

	if _, err := e.svc.SignIn(e.ctx, "ada@example.com", "wrong password"); !errors.Is(err, account.ErrInvalidCredentials) {
		t.Fatalf("wrong password: %v", err)
	}
	before := password.VerifyCount()
	if _, err := e.svc.SignIn(e.ctx, "nobody@example.com", pw); !errors.Is(err, account.ErrInvalidCredentials) {
		t.Fatalf("unknown email: %v", err)
	}
	if n := password.VerifyCount() - before; n != 1 {
		t.Fatalf("unknown email ran %d verifications, want 1", n)
	}
}

func TestSignInWithoutPasswordRunsVerification(t *testing.T) {
	// Not parallel: password.VerifyCount counts the whole process.
	e := setup(t)
	oauthOnlyUser(t, e, "ada@example.com")
	before := password.VerifyCount()
	if _, err := e.svc.SignIn(e.ctx, "ada@example.com", pw); !errors.Is(err, account.ErrInvalidCredentials) {
		t.Fatalf("err = %v", err)
	}
	if n := password.VerifyCount() - before; n != 1 {
		t.Fatalf("password-less account ran %d verifications, want 1", n)
	}
}

func TestSignInFailuresRateLimited(t *testing.T) {
	t.Parallel()
	e := setup(t)
	e.signUp(t, "ada@example.com")
	for i := 0; i < 5; i++ {
		if _, err := e.svc.SignIn(e.ctx, "Ada@example.com", "wrong password"); !errors.Is(err, account.ErrInvalidCredentials) {
			t.Fatalf("failure %d: %v", i+1, err)
		}
	}
	_, err := e.svc.SignIn(e.ctx, "ada@example.com", pw)
	wantRateLimited(t, err, 15*time.Minute)
	// Another email is unaffected.
	if _, err := e.svc.SignIn(e.ctx, "bob@example.com", pw); !errors.Is(err, account.ErrInvalidCredentials) {
		t.Fatalf("other email: %v", err)
	}
	e.clk.advance(3 * time.Minute) // one token refills every 3 minutes
	if _, err := e.svc.SignIn(e.ctx, "ada@example.com", pw); err != nil {
		t.Fatalf("after refill: %v", err)
	}
}

// Concurrent wrong guesses for one email cannot exceed the budget: each reserves its token
// before the (slow) verification.
func TestSignInConcurrentFailuresBounded(t *testing.T) {
	// Not parallel: password.VerifyCount counts the whole process.
	e := setup(t)
	e.signUp(t, "ada@example.com")
	const n = 10
	before := password.VerifyCount()
	var wg sync.WaitGroup
	errs := make([]error, n)
	for i := range errs {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_, errs[i] = e.svc.SignIn(e.ctx, "ada@example.com", "wrong password")
		}()
	}
	wg.Wait()
	invalid, limited := 0, 0
	for _, err := range errs {
		var rl *account.RateLimitedError
		switch {
		case errors.Is(err, account.ErrInvalidCredentials):
			invalid++
		case errors.As(err, &rl):
			limited++
		default:
			t.Fatalf("unexpected error: %v", err)
		}
	}
	if invalid != 5 || limited != n-5 {
		t.Fatalf("invalid = %d, rate limited = %d; want 5 and %d", invalid, limited, n-5)
	}
	if got := password.VerifyCount() - before; got > 5 {
		t.Fatalf("%d verifications ran, want at most 5", got)
	}
}

// Four failures leave one guess: the right password then succeeds and gives its token back.
func TestSignInSuccessRefundsReservation(t *testing.T) {
	t.Parallel()
	e := setup(t)
	e.signUp(t, "ada@example.com")
	for i := 0; i < 4; i++ {
		if _, err := e.svc.SignIn(e.ctx, "ada@example.com", "wrong password"); !errors.Is(err, account.ErrInvalidCredentials) {
			t.Fatalf("failure %d: %v", i+1, err)
		}
	}
	for i := 0; i < 3; i++ {
		if _, err := e.svc.SignIn(e.ctx, "ada@example.com", pw); err != nil {
			t.Fatalf("right password %d: %v", i+1, err)
		}
	}
	if _, err := e.svc.SignIn(e.ctx, "ada@example.com", "wrong password"); !errors.Is(err, account.ErrInvalidCredentials) {
		t.Fatalf("fifth failure: %v", err)
	}
	_, err := e.svc.SignIn(e.ctx, "ada@example.com", pw)
	wantRateLimited(t, err, 15*time.Minute)
}

// A sign-in with a hash made with outdated parameters stores a hash with the current ones
// (spec §3.3).
func TestSignInRehashesOutdatedHash(t *testing.T) {
	t.Parallel()
	e := setup(t)
	r := e.signUp(t, "ada@example.com")
	salt := []byte("0123456789abcdef")
	key := argon2.IDKey([]byte(pw), salt, 1, 19456, 1, 32) // t=1: outdated
	b64 := base64.RawStdEncoding
	old := fmt.Sprintf("$argon2id$v=%d$m=19456,t=1,p=1$%s$%s", argon2.Version, b64.EncodeToString(salt), b64.EncodeToString(key))
	if _, err := e.pool.Exec(e.ctx, `UPDATE app_user SET password_hash = $2 WHERE id = $1`, r.Me.UserID, old); err != nil {
		t.Fatal(err)
	}
	if _, err := e.svc.SignIn(e.ctx, "ada@example.com", pw); err != nil {
		t.Fatal(err)
	}
	var stored string
	if err := e.pool.QueryRow(e.ctx, `SELECT password_hash FROM app_user WHERE id = $1`, r.Me.UserID).Scan(&stored); err != nil {
		t.Fatal(err)
	}
	if stored == old || !strings.HasPrefix(stored, "$argon2id$v=19$m=19456,t=2,p=1$") {
		t.Fatalf("stored hash = %q, want current parameters", stored)
	}
	if _, err := e.svc.SignIn(e.ctx, "ada@example.com", pw); err != nil {
		t.Fatalf("sign-in with the rehashed password: %v", err)
	}
}

// oauthOnlyUser creates a user with no password, plus their workspace, as OAuth sign-up would.
func oauthOnlyUser(t *testing.T, e *env, email string) uuid.UUID {
	t.Helper()
	uid := uuid.New()
	tx, err := e.pool.Begin(e.ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = tx.Rollback(e.ctx) }()
	if _, err := tx.Exec(e.ctx, `INSERT INTO app_user (id, email) VALUES ($1, $2)`, uid, email); err != nil {
		t.Fatal(err)
	}
	if _, err := tx.Exec(e.ctx, `INSERT INTO oauth_identity (provider, subject, user_id, email) VALUES ('github', '42', $1, $2)`, uid, email); err != nil {
		t.Fatal(err)
	}
	if _, err := createWorkspace(e.ctx, tx, uid); err != nil {
		t.Fatal(err)
	}
	if err := tx.Commit(e.ctx); err != nil {
		t.Fatal(err)
	}
	return uid
}

func TestConfirmResetRevokesEverySession(t *testing.T) {
	t.Parallel()
	e := setup(t)
	r := e.signUp(t, "ada@example.com")
	if _, err := e.svc.SignIn(e.ctx, "ada@example.com", pw); err != nil {
		t.Fatal(err)
	}
	if err := e.svc.RequestReset(e.ctx, "ada@example.com"); err != nil {
		t.Fatal(err)
	}
	if s := e.mail.last(t).Subject; !strings.HasPrefix(s, "Reset your todopia password: ") {
		t.Fatalf("subject = %q", s)
	}
	code := e.mail.code(t)
	if _, err := e.svc.ConfirmReset(e.ctx, "ada@example.com", code, "short"); !errors.Is(err, password.ErrWeak) {
		t.Fatalf("weak password: %v", err)
	}
	got, err := e.svc.ConfirmReset(e.ctx, "ada@example.com", code, "a brand new password")
	if err != nil {
		t.Fatal(err)
	}
	if got.Me.UserID != r.Me.UserID || got.Token == "" {
		t.Fatalf("result = %+v", got)
	}
	if n := e.count(t, `SELECT count(*) FROM session WHERE user_id = $1`, r.Me.UserID); n != 1 {
		t.Fatalf("sessions = %d, want only the new one", n)
	}
	if n := e.count(t, `SELECT count(*) FROM session WHERE token_hash = $1`, hashOf(got.Token)); n != 1 {
		t.Fatal("new session missing")
	}
	calls, seen := e.sock.got()
	if len(calls) != 1 || calls[0] != "CloseSessions "+r.Me.UserID.String()+" nil" || seen[0] != 1 {
		t.Fatalf("socket calls = %v (sessions seen %v), want one CloseSessions(user, nil) after commit", calls, seen)
	}
	if _, err := e.svc.SignIn(e.ctx, "ada@example.com", pw); !errors.Is(err, account.ErrInvalidCredentials) {
		t.Fatalf("old password still works: %v", err)
	}
	if _, err := e.svc.SignIn(e.ctx, "ada@example.com", "a brand new password"); err != nil {
		t.Fatalf("new password: %v", err)
	}
	if _, err := e.svc.ConfirmReset(e.ctx, "ada@example.com", code, "a brand new password"); !errors.Is(err, emailcode.ErrExpired) {
		t.Fatalf("reused code: %v", err)
	}
}

func TestResetAddsPasswordToOAuthOnlyAccount(t *testing.T) {
	t.Parallel()
	e := setup(t)
	uid := oauthOnlyUser(t, e, "ada@example.com")
	if err := e.svc.RequestReset(e.ctx, "ada@example.com"); err != nil {
		t.Fatal(err)
	}
	got, err := e.svc.ConfirmReset(e.ctx, "ada@example.com", e.mail.code(t), pw)
	if err != nil {
		t.Fatal(err)
	}
	if got.Me.UserID != uid || !got.Me.HasPassword || len(got.Me.Providers) != 1 || got.Me.Providers[0] != "github" {
		t.Fatalf("Me = %+v", got.Me)
	}
	if _, err := e.svc.SignIn(e.ctx, "ada@example.com", pw); err != nil {
		t.Fatal(err)
	}
}

func TestRequestResetUnknownEmailSendsNotice(t *testing.T) {
	t.Parallel()
	e := setup(t)
	if err := e.svc.RequestReset(e.ctx, "nobody@example.com"); err != nil {
		t.Fatal(err)
	}
	all := e.mail.all()
	if len(all) != 1 {
		t.Fatalf("mails sent = %d, want the notice", len(all))
	}
	notice := all[0]
	if notice.To != "nobody@example.com" || notice.Subject != "Reset your todopia password" ||
		!strings.Contains(notice.Text, "no todopia account uses this address") || !strings.Contains(notice.Text, "sign up") ||
		codeRe.MatchString(notice.Text) || codeRe.MatchString(notice.HTML) {
		t.Fatalf("notice = %+v", notice)
	}
	// A reset token is issued (never mailed): a wrong code answers ErrInvalid as for a real
	// account, and even the right one only reaches ConfirmReset's missing-user ErrExpired.
	if n := e.count(t, `SELECT count(*) FROM email_token WHERE email = 'nobody@example.com' AND purpose = 'reset'`); n != 1 {
		t.Fatalf("reset tokens = %d, want 1", n)
	}
	if _, err := e.svc.ConfirmReset(e.ctx, "nobody@example.com", e.wrongCode(t, "nobody@example.com", emailcode.Reset), pw); !errors.Is(err, emailcode.ErrInvalid) {
		t.Fatalf("wrong code for an unknown email = %v, want ErrInvalid", err)
	}
	if n := e.count(t, `SELECT count(*) FROM app_user`); n != 0 {
		t.Fatal("reset created an account")
	}
	// The per-email budget is spent either way, so a 429 does not reveal whether it exists.
	wantRateLimited(t, e.svc.RequestReset(e.ctx, "nobody@example.com"), time.Minute)
}

func TestChangePassword(t *testing.T) {
	t.Parallel()
	e := setup(t)
	r := e.signUp(t, "ada@example.com")
	other, err := e.svc.SignIn(e.ctx, "ada@example.com", pw)
	if err != nil {
		t.Fatal(err)
	}
	cur := session.Info{UserID: r.Me.UserID, TokenHash: hashOf(r.Token)}

	if err := e.svc.ChangePassword(e.ctx, cur, "wrong password", "a brand new password"); !errors.Is(err, account.ErrInvalidCredentials) {
		t.Fatalf("wrong current: %v", err)
	}
	if err := e.svc.ChangePassword(e.ctx, cur, pw, "short"); !errors.Is(err, password.ErrWeak) {
		t.Fatalf("weak: %v", err)
	}
	if err := e.svc.ChangePassword(e.ctx, cur, pw, "a brand new password"); err != nil {
		t.Fatal(err)
	}
	if n := e.count(t, `SELECT count(*) FROM session WHERE token_hash = $1`, hashOf(r.Token)); n != 1 {
		t.Fatal("current session revoked")
	}
	if n := e.count(t, `SELECT count(*) FROM session WHERE token_hash = $1`, hashOf(other.Token)); n != 0 {
		t.Fatal("other session kept")
	}
	calls, seen := e.sock.got()
	if len(calls) != 1 || calls[0] != "CloseSessions "+r.Me.UserID.String()+" keep" || seen[0] != 1 {
		t.Fatalf("socket calls = %v (sessions seen %v), want CloseSessions(user, cur) after commit", calls, seen)
	}
	if _, err := e.svc.SignIn(e.ctx, "ada@example.com", "a brand new password"); err != nil {
		t.Fatal(err)
	}
}

// Wrong guesses of the current password spend the per-email sign-in-failure budget.
func TestChangePasswordGuessesRateLimited(t *testing.T) {
	t.Parallel()
	e := setup(t)
	r := e.signUp(t, "ada@example.com")
	cur := session.Info{UserID: r.Me.UserID, TokenHash: hashOf(r.Token)}
	for i := 0; i < 5; i++ {
		if err := e.svc.ChangePassword(e.ctx, cur, "wrong password", "a brand new password"); !errors.Is(err, account.ErrInvalidCredentials) {
			t.Fatalf("guess %d: %v", i+1, err)
		}
	}
	wantRateLimited(t, e.svc.ChangePassword(e.ctx, cur, pw, "a brand new password"), 15*time.Minute)
	// The budget is the same one sign-in uses.
	_, err := e.svc.SignIn(e.ctx, "ada@example.com", pw)
	wantRateLimited(t, err, 15*time.Minute)
}

func TestChangePasswordWithoutPassword(t *testing.T) {
	t.Parallel()
	e := setup(t)
	uid := oauthOnlyUser(t, e, "ada@example.com")
	cur := session.Info{UserID: uid, TokenHash: hashOf("whatever")}
	if err := e.svc.ChangePassword(e.ctx, cur, "", "a brand new password"); !errors.Is(err, account.ErrNoPassword) {
		t.Fatalf("err = %v, want ErrNoPassword", err)
	}
}

func TestSignOut(t *testing.T) {
	t.Parallel()
	e := setup(t)
	r := e.signUp(t, "ada@example.com")
	other, err := e.svc.SignIn(e.ctx, "ada@example.com", pw)
	if err != nil {
		t.Fatal(err)
	}
	if err := e.svc.SignOut(e.ctx, session.Info{UserID: r.Me.UserID, TokenHash: hashOf(r.Token)}); err != nil {
		t.Fatal(err)
	}
	if e.count(t, `SELECT count(*) FROM session WHERE token_hash = $1`, hashOf(r.Token)) != 0 ||
		e.count(t, `SELECT count(*) FROM session WHERE token_hash = $1`, hashOf(other.Token)) != 1 {
		t.Fatal("SignOut must delete exactly the current session")
	}
	calls, seen := e.sock.got()
	if len(calls) != 1 || calls[0] != "CloseSession" || seen[0] != 0 {
		t.Fatalf("socket calls = %v (rows seen %v), want CloseSession after the delete", calls, seen)
	}

	if err := e.svc.SignOutAll(e.ctx, r.Me.UserID); err != nil {
		t.Fatal(err)
	}
	if n := e.count(t, `SELECT count(*) FROM session WHERE user_id = $1`, r.Me.UserID); n != 0 {
		t.Fatalf("sessions after SignOutAll = %d", n)
	}
	calls, seen = e.sock.got()
	if len(calls) != 2 || calls[1] != "CloseSessions "+r.Me.UserID.String()+" nil" || seen[1] != 0 {
		t.Fatalf("socket calls = %v (sessions seen %v)", calls, seen)
	}
}

// accountRows counts the rows of every spec 2.6 table that belong to the user.
func accountRows(t *testing.T, e *env, uid, ws uuid.UUID, email string) map[string]int {
	t.Helper()
	out := map[string]int{}
	for table, c := range map[string]struct {
		sql string
		arg any
	}{
		"changes":          {`SELECT count(*) FROM changes WHERE workspace_id = $1`, ws},
		"applied_mutation": {`SELECT count(*) FROM applied_mutation WHERE workspace_id = $1`, ws},
		"task":             {`SELECT count(*) FROM task WHERE workspace_id = $1`, ws},
		"tag":              {`SELECT count(*) FROM tag WHERE workspace_id = $1`, ws},
		"goal":             {`SELECT count(*) FROM goal WHERE workspace_id = $1`, ws},
		"goal_checkin":     {`SELECT count(*) FROM goal_checkin WHERE workspace_id = $1`, ws},
		"life_record":      {`SELECT count(*) FROM life_record WHERE workspace_id = $1`, ws},
		"life_photo":       {`SELECT count(*) FROM life_photo WHERE workspace_id = $1`, ws},
		"task_tag":         {`SELECT count(*) FROM task_tag WHERE workspace_id = $1`, ws},
		"list":             {`SELECT count(*) FROM list WHERE workspace_id = $1`, ws},
		"user_settings":    {`SELECT count(*) FROM user_settings WHERE workspace_id = $1`, ws},
		"member":           {`SELECT count(*) FROM member WHERE user_id = $1`, uid},
		"workspace":        {`SELECT count(*) FROM workspace WHERE owner_id = $1`, uid},
		"oauth_identity":   {`SELECT count(*) FROM oauth_identity WHERE user_id = $1`, uid},
		"email_token":      {`SELECT count(*) FROM email_token WHERE email = $1`, email},
		"session":          {`SELECT count(*) FROM session WHERE user_id = $1`, uid},
		"auth_handoff":     {`SELECT count(*) FROM auth_handoff WHERE user_id = $1`, uid},
		"app_user":         {`SELECT count(*) FROM app_user WHERE id = $1`, uid},
	} {
		out[table] = e.count(t, c.sql, c.arg)
	}
	return out
}

// fillAccount adds a row to every spec 2.6 table the sign-up flow left empty.
func fillAccount(t *testing.T, e *env, r account.Result, subject string) {
	t.Helper()
	var inbox uuid.UUID
	if err := e.pool.QueryRow(e.ctx, `SELECT id FROM list WHERE workspace_id = $1`, r.Me.WorkspaceID).Scan(&inbox); err != nil {
		t.Fatal(err)
	}
	for _, st := range []struct {
		sql  string
		args []any
	}{
		{`INSERT INTO task (id, workspace_id, list_id, title, sort_key) VALUES ($1, $2, $3, 't', 'a')`, []any{uuid.New(), r.Me.WorkspaceID, inbox}},
		// M5c: a reminded task with its queue row, and a push subscription of the account's session.
		{`WITH t AS (INSERT INTO task (id, workspace_id, list_id, title, sort_key, schedule_kind, start_date, end_date, reminders)
			VALUES (gen_random_uuid(), $1, $2, 'r', 'b', 'all_day', '2026-12-01', '2026-12-01', '[{"days_before": 0, "minute": 540}]') RETURNING id)
			INSERT INTO reminder_queue (task_id, reminder, workspace_id, occurrence, fire_at) SELECT id, 'd0m540', $1, '2026-12-01', now() FROM t`,
			[]any{r.Me.WorkspaceID, inbox}},
		{`INSERT INTO push_subscription (id, user_id, session_hash, endpoint, p256dh, auth)
			SELECT gen_random_uuid(), $1::uuid, token_hash, 'https://fcm.googleapis.com/fcm/send/' || $1::uuid::text, '\x04', '\x00' FROM session WHERE user_id = $1::uuid LIMIT 1`,
			[]any{r.Me.UserID}},
		{`INSERT INTO applied_mutation (workspace_id, client_mut_id, sync_id) VALUES ($1, gen_random_uuid(), 1)`, []any{r.Me.WorkspaceID}},
		// ADR 0069: a goal with a check-in, and a task linked to it.
		{`WITH g AS (INSERT INTO goal (id, workspace_id, title, color, start_value, start_date, target_value, sort_key)
			VALUES (gen_random_uuid(), $1, 'g', 'blue', 0, '2026-01-01', 10, 'a') RETURNING id)
			INSERT INTO goal_checkin (id, workspace_id, goal_id, date, value) SELECT gen_random_uuid(), $1, id, '2026-01-02', 1 FROM g`,
			[]any{r.Me.WorkspaceID}},
		{`UPDATE task SET goal_id = (SELECT id FROM goal WHERE workspace_id = $1) WHERE workspace_id = $1`, []any{r.Me.WorkspaceID}},
		// ADR 0096: a life record and a photo.
		{`INSERT INTO life_record (id, workspace_id, collection, key, data) VALUES (gen_random_uuid(), $1, 'moods', '2026-12-31', '{}')`, []any{r.Me.WorkspaceID}},
		{`INSERT INTO life_photo (id, workspace_id, mime, size_bytes) VALUES (gen_random_uuid(), $1, 'image/webp', 10)`, []any{r.Me.WorkspaceID}},
		{`INSERT INTO oauth_identity (provider, subject, user_id, email) VALUES ('github', $1, $2, $3)`, []any{subject, r.Me.UserID, r.Me.Email}},
		{`INSERT INTO email_token (email, purpose, code_hash, salt, sent_at, expires_at) VALUES ($1, 'reset', '\x00', '\x00', now(), now() + interval '1 hour')`, []any{r.Me.Email}},
		// ADR 0044: a pending native OAuth handoff.
		{`INSERT INTO auth_handoff (code_hash, user_id, challenge, expires_at) VALUES (gen_random_uuid()::text::bytea, $1, '\x00', now() + interval '1 minute')`, []any{r.Me.UserID}},
	} {
		if _, err := e.pool.Exec(e.ctx, st.sql, st.args...); err != nil {
			t.Fatalf("%s: %v", st.sql, err)
		}
	}
}

func TestConfirmDelete(t *testing.T) {
	t.Parallel()
	e := setup(t)
	ada := e.signUp(t, "ada@example.com")
	bob := e.signUp(t, "bob@example.com")
	fillAccount(t, e, ada, "1")
	fillAccount(t, e, bob, "2")
	seedTags(t, e, ada)
	seedTags(t, e, bob)
	for _, r := range []account.Result{ada, bob} {
		for table, n := range accountRows(t, e, r.Me.UserID, r.Me.WorkspaceID, r.Me.Email) {
			if n == 0 {
				t.Fatalf("seed: %s has no row for %s", table, r.Me.Email)
			}
		}
	}
	bobBefore := accountRows(t, e, bob.Me.UserID, bob.Me.WorkspaceID, bob.Me.Email)

	if err := e.svc.RequestDelete(e.ctx, ada.Me.UserID); err != nil {
		t.Fatal(err)
	}
	msg := e.mail.last(t)
	if msg.To != "ada@example.com" || !strings.HasPrefix(msg.Subject, "Confirm deleting your todopia account: ") {
		t.Fatalf("mail = %q to %q", msg.Subject, msg.To)
	}
	code := e.mail.code(t)
	if err := e.svc.ConfirmDelete(e.ctx, ada.Me.UserID, "abc"); !errors.Is(err, emailcode.ErrInvalid) {
		t.Fatalf("malformed code: %v", err)
	}
	if err := e.svc.ConfirmDelete(e.ctx, ada.Me.UserID, code); err != nil {
		t.Fatal(err)
	}
	for table, n := range accountRows(t, e, ada.Me.UserID, ada.Me.WorkspaceID, ada.Me.Email) {
		if n != 0 {
			t.Errorf("%s still has %d rows of the deleted account", table, n)
		}
	}
	for table, n := range accountRows(t, e, bob.Me.UserID, bob.Me.WorkspaceID, bob.Me.Email) {
		if n != bobBefore[table] {
			t.Errorf("%s: other account has %d rows, had %d", table, n, bobBefore[table])
		}
	}
	calls, seen := e.sock.got()
	if len(calls) != 1 || calls[0] != "CloseSessions "+ada.Me.UserID.String()+" nil" || seen[0] != 0 {
		t.Fatalf("socket calls = %v (sessions seen %v), want CloseSessions(user, nil) after commit", calls, seen)
	}
}

// userRefColumns lists every (table, column) of the schema that ties a row to a user or a
// workspace, from information_schema, so a table added later is covered without editing
// this test's queries.
func userRefColumns(t *testing.T, e *env) [][2]string {
	t.Helper()
	rows, err := e.pool.Query(e.ctx, `SELECT table_name, column_name FROM information_schema.columns
		WHERE table_schema = current_schema() AND column_name IN ('workspace_id', 'user_id', 'owner_id')
		ORDER BY table_name, column_name`)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	var out [][2]string
	for rows.Next() {
		var table, col string
		if err := rows.Scan(&table, &col); err != nil {
			t.Fatal(err)
		}
		out = append(out, [2]string{table, col})
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	return out
}

// userRowCounts counts the rows of r's account in every userRefColumns table (by workspace
// for workspace_id, by user for user_id/owner_id), plus app_user by id and email_token by
// email, keyed "table.column".
func userRowCounts(t *testing.T, e *env, cols [][2]string, r account.Result) map[string]int {
	t.Helper()
	out := map[string]int{
		"app_user.id":       e.count(t, `SELECT count(*) FROM app_user WHERE id = $1`, r.Me.UserID),
		"email_token.email": e.count(t, `SELECT count(*) FROM email_token WHERE email = $1`, r.Me.Email),
	}
	for _, c := range cols {
		arg := any(r.Me.UserID)
		if c[1] == "workspace_id" {
			arg = r.Me.WorkspaceID
		}
		sql := `SELECT count(*) FROM ` + pgx.Identifier{c[0]}.Sanitize() + ` WHERE ` + pgx.Identifier{c[1]}.Sanitize() + ` = $1`
		out[c[0]+"."+c[1]] = e.count(t, sql, arg)
	}
	return out
}

// seedNested gives r's workspace nested lists (three levels) with nested tasks (three
// levels) in each, on top of fillAccount's rows.
func seedNested(t *testing.T, e *env, r account.Result) {
	t.Helper()
	var parent *uuid.UUID
	for depth := 0; depth < 3; depth++ {
		list := uuid.New()
		if _, err := e.pool.Exec(e.ctx, `INSERT INTO list (id, workspace_id, parent_id, name, sort_key, kind) VALUES ($1, $2, $3, 'l', 'b', 'custom')`,
			list, r.Me.WorkspaceID, parent); err != nil {
			t.Fatal(err)
		}
		parent = &list
		var parentTask *uuid.UUID
		for td := 0; td < 3; td++ {
			task := uuid.New()
			if _, err := e.pool.Exec(e.ctx, `INSERT INTO task (id, workspace_id, list_id, parent_task_id, title, sort_key) VALUES ($1, $2, $3, $4, 't', 'b')`,
				task, r.Me.WorkspaceID, list, parentTask); err != nil {
				t.Fatal(err)
			}
			parentTask = &task
		}
	}
}

// seedTags gives r's workspace a tag linked to every one of its tasks, nested ones included
// (the tag and task_tag tables).
func seedTags(t *testing.T, e *env, r account.Result) {
	t.Helper()
	tag := uuid.New()
	for _, st := range []struct {
		sql  string
		args []any
	}{
		{`INSERT INTO tag (id, workspace_id, name, sort_key) VALUES ($1, $2, 'work', 'b')`, []any{tag, r.Me.WorkspaceID}},
		{`INSERT INTO task_tag (id, workspace_id, task_id, tag_id) SELECT gen_random_uuid(), $1, id, $2 FROM task WHERE workspace_id = $1`, []any{r.Me.WorkspaceID, tag}},
	} {
		if _, err := e.pool.Exec(e.ctx, st.sql, st.args...); err != nil {
			t.Fatalf("%s: %v", st.sql, err)
		}
	}
}

// seedAttachments gives every task of r's workspace an attachment and a reference to it (M5d).
func seedAttachments(t *testing.T, e *env, r account.Result) {
	t.Helper()
	for _, sql := range []string{
		`INSERT INTO attachment (id, workspace_id, task_id, kind, name, mime, size_bytes, unreferenced_since, created_at)
			SELECT gen_random_uuid(), $1, id, 'file', 'a.pdf', 'application/pdf', 10, now(), now() FROM task WHERE workspace_id = $1`,
		`INSERT INTO attachment_ref (workspace_id, task_id, attachment_id) SELECT $1, task_id, id FROM attachment WHERE workspace_id = $1`,
	} {
		if _, err := e.pool.Exec(e.ctx, sql, r.Me.WorkspaceID); err != nil {
			t.Fatalf("%s: %v", sql, err)
		}
	}
}

// seedImports gives the workspace an import run (the user's own) with one entity it created (TickTick import,
// ADR 0037): import_run hangs on the workspace and import_entity on the run, both removed by the workspace's cascade.
func seedImports(t *testing.T, e *env, r account.Result) {
	t.Helper()
	if _, err := e.pool.Exec(e.ctx, `INSERT INTO import_run (id, workspace_id, user_id, source, started_at, finished_at)
		VALUES (gen_random_uuid(), $1, $2, 'ticktick_file', now(), now())`, r.Me.WorkspaceID, r.Me.UserID); err != nil {
		t.Fatal(err)
	}
	if _, err := e.pool.Exec(e.ctx, `INSERT INTO import_entity (run_id, kind, entity_id, source_key)
		SELECT id, 'task', gen_random_uuid(), '1' FROM import_run WHERE workspace_id = $1`, r.Me.WorkspaceID); err != nil {
		t.Fatal(err)
	}
}

// seedCalendars gives the account a connected calendar account (external calendars, ADR 0045) with its
// secret, one calendar with its source, one event, one source event, one job and a connect state; the refresh token is
// md5(user id), so a test can tell whose token the revocation outbox holds.
func seedCalendars(t *testing.T, e *env, r account.Result) {
	t.Helper()
	ws, user := r.Me.WorkspaceID, r.Me.UserID
	for _, st := range []struct {
		sql  string
		args []any
	}{
		{`INSERT INTO calendar_account (id, workspace_id, user_id, provider, email, created_at, updated_at)
			VALUES (gen_random_uuid(), $1, $2, 'google', 'work@example.com', now(), now())`, []any{ws, user}},
		{`INSERT INTO calendar_account_secret (account_id, user_id, provider, subject, refresh_token, token_key_id)
			SELECT id, $2::uuid, 'google', 'sub-' || $2::uuid::text, decode(md5($2::uuid::text), 'hex'), 'k1' FROM calendar_account WHERE workspace_id = $1`, []any{ws, user}},
		{`INSERT INTO external_calendar (id, workspace_id, account_id, name, color, access, load_state, sort_key, created_at, updated_at)
			SELECT gen_random_uuid(), $1, id, 'Meetings', 'blue', 'owner', 'loaded', 'a', now(), now() FROM calendar_account WHERE workspace_id = $1`, []any{ws}},
		{`INSERT INTO external_calendar_source (calendar_id, account_id, provider_id)
			SELECT id, account_id, 'primary' FROM external_calendar WHERE workspace_id = $1`, []any{ws}},
		{`INSERT INTO external_event (id, workspace_id, calendar_id, title, schedule_kind, start_at, end_at, tz, response, kind, created_at, updated_at)
			SELECT gen_random_uuid(), $1, id, 'Sync', 'timed', now(), now() + interval '1 hour', 'UTC', 'none', 'default', now(), now()
			FROM external_calendar WHERE workspace_id = $1`, []any{ws}},
		{`INSERT INTO calendar_source_event (calendar_id, provider_id, data, updated_at)
			SELECT id, 'e1', '{}', now() FROM external_calendar WHERE workspace_id = $1`, []any{ws}},
		{`INSERT INTO calendar_job (target_id, kind, workspace_id, account_id, due_at)
			SELECT id, 'list', $1, id, now() FROM calendar_account WHERE workspace_id = $1`, []any{ws}},
		{`INSERT INTO calendar_connect (state, user_id, workspace_id, verifier, expires_at)
			VALUES ('st-' || $1::uuid::text, $1::uuid, $2, 'v', now() + interval '10 minutes')`, []any{user, ws}},
	} {
		if _, err := e.pool.Exec(e.ctx, st.sql, st.args...); err != nil {
			t.Fatalf("%s: %v", st.sql, err)
		}
	}
}

// seedBilling gives the account its billing rows (billing spec §5.11, ADR 0064): the synced entitlement, the billing
// account, a subscription, a paid Lifetime purchase, a lifecycle mail and a weekly report. The transaction id is the user id, so a test
// can find the account's purchase after the account is gone.
func seedBilling(t *testing.T, e *env, r account.Result) {
	t.Helper()
	ws, user := r.Me.WorkspaceID, r.Me.UserID
	for _, st := range []struct {
		sql  string
		args []any
	}{
		{`INSERT INTO entitlement (id, workspace_id, user_id, plan, access_until) VALUES ($2, $1, $2, 'trial', now() + interval '14 days')`,
			[]any{ws, user}},
		{`INSERT INTO billing_account (user_id, trial_ends_at, paddle_customer_id, source)
			VALUES ($1::uuid, now() + interval '14 days', 'ctm_' || $1::uuid::text, 'signup')`, []any{user}},
		{`INSERT INTO billing_subscription (paddle_subscription_id, user_id, product, status, period_ends_at, last_event_at)
			VALUES ('sub_' || $1::uuid::text, $1::uuid, 'pro-monthly', 'canceled', now(), now())`, []any{user}},
		{`INSERT INTO billing_purchase (paddle_transaction_id, user_id, product, amount_minor, currency, origin, status)
			VALUES ('txn_' || $1::uuid::text, $1::uuid, 'lifetime', 4900, 'USD', 'web', 'paid')`, []any{user}},
		{`INSERT INTO lifecycle_mail (user_id, kind, status, due_at) VALUES ($1, 'personal_hello', 'sent', now())`, []any{user}},
		{`INSERT INTO weekly_report (user_id, week_start, status) VALUES ($1, '2026-12-07', 'sent')`, []any{user}},
		{`INSERT INTO billing_guest_purchase (paddle_transaction_id, status, user_id, amount_minor, currency, origin, paid_at, created_at)
			VALUES ('txn_guest_' || $1::uuid::text, 'taken', $1, 999, 'USD', 'web', now(), now())`, []any{user}},
		{`INSERT INTO billing_lifetime_checkout (paddle_transaction_id, user_id, amount_minor, created_at)
			VALUES ('txn_' || $1::uuid::text, $1::uuid, 4900, now())`, []any{user}},
		{`INSERT INTO billing_dodo_checkout (id, user_id, product, amount_minor, created_at) VALUES (gen_random_uuid(), $1, 'chill', 999, now())`, []any{user}},
	} {
		if _, err := e.pool.Exec(e.ctx, st.sql, st.args...); err != nil {
			t.Fatalf("%s: %v", st.sql, err)
		}
	}
}

// fkReferencing returns every foreign key (referencing table, column, referenced table) that
// reaches one of tables, transitively: a table referencing a reached table is reached too, so a
// table tied to an account only through foreign keys (no workspace_id/user_id, such as a future
// link table) is found. It requires single-column keys referencing an id column, except a
// key of a table that tables already covers (push_subscription -> session.token_hash): its
// rows are counted by their own user_id or workspace_id, so the walk skips that key.
func fkReferencing(t *testing.T, e *env, tables []string) [][3]string {
	t.Helper()
	rows, err := e.pool.Query(e.ctx, `SELECT c.conrelid::regclass::text, a.attname, c.confrelid::regclass::text,
			cardinality(c.conkey), fa.attname, c.conname
		FROM pg_constraint c
		JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
		JOIN pg_attribute fa ON fa.attrelid = c.confrelid AND fa.attnum = c.confkey[1]
		WHERE c.contype = 'f' AND c.connamespace = current_schema()::regnamespace
		ORDER BY 1, 2`)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	var all [][3]string
	for rows.Next() {
		var fk [3]string
		var cols int
		var refCol, name string
		if err := rows.Scan(&fk[0], &fk[1], &fk[2], &cols, &refCol, &name); err != nil {
			t.Fatal(err)
		}
		if cols != 1 || refCol != "id" {
			if cols == 1 && slices.Contains(tables, fk[0]) {
				continue
			}
			t.Fatalf("foreign key %s is not a single column referencing id; extend the walk", name)
		}
		all = append(all, fk)
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	reached := map[string]bool{}
	for _, tb := range tables {
		reached[tb] = true
	}
	var out [][3]string
	taken := make([]bool, len(all))
	for grew := true; grew; {
		grew = false
		for i, fk := range all {
			if !taken[i] && reached[fk[2]] {
				taken[i], reached[fk[0]], grew = true, true, true
				out = append(out, fk)
			}
		}
	}
	return out
}

// idTables returns the tables of the schema that have an id column.
func idTables(t *testing.T, e *env) map[string]bool {
	t.Helper()
	rows, err := e.pool.Query(e.ctx, `SELECT table_name::text FROM information_schema.columns
		WHERE table_schema = current_schema() AND column_name = 'id'`)
	if err != nil {
		t.Fatal(err)
	}
	names, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		t.Fatal(err)
	}
	out := map[string]bool{}
	for _, n := range names {
		out[n] = true
	}
	return out
}

// ownedIDs returns the ids of r's rows in every table with an id column (hasID) that holds
// account rows: rows tied to the account by a userRefColumns column (app_user by id), then,
// along fks until nothing changes, rows referencing an owned row.
func ownedIDs(t *testing.T, e *env, cols [][2]string, fks [][3]string, hasID map[string]bool, r account.Result) map[string][]string {
	t.Helper()
	owned := map[string]map[string]bool{"app_user": {r.Me.UserID.String(): true}}
	add := func(table, sql string, arg any) bool {
		rows, err := e.pool.Query(e.ctx, sql, arg)
		if err != nil {
			t.Fatalf("%s: %v", sql, err)
		}
		ids, err := pgx.CollectRows(rows, pgx.RowTo[string])
		if err != nil {
			t.Fatal(err)
		}
		if owned[table] == nil {
			owned[table] = map[string]bool{}
		}
		grew := false
		for _, id := range ids {
			grew = grew || !owned[table][id]
			owned[table][id] = true
		}
		return grew
	}
	for _, c := range cols {
		if !hasID[c[0]] {
			continue
		}
		arg := any(r.Me.UserID)
		if c[1] == "workspace_id" {
			arg = r.Me.WorkspaceID
		}
		add(c[0], `SELECT id::text FROM `+pgx.Identifier{c[0]}.Sanitize()+` WHERE `+pgx.Identifier{c[1]}.Sanitize()+` = $1`, arg)
	}
	for grew := true; grew; {
		grew = false
		for _, fk := range fks {
			if hasID[fk[0]] && len(owned[fk[2]]) > 0 {
				sql := `SELECT id::text FROM ` + pgx.Identifier{fk[0]}.Sanitize() + ` WHERE ` + pgx.Identifier{fk[1]}.Sanitize() + `::text = ANY($1)`
				grew = add(fk[0], sql, keys(owned[fk[2]])) || grew
			}
		}
	}
	out := map[string][]string{}
	for table, ids := range owned {
		out[table] = keys(ids)
	}
	return out
}

func keys(m map[string]bool) []string {
	out := make([]string, 0, len(m))
	for k := range m {
		out = append(out, k)
	}
	return out
}

// remainingRows counts, per table, the rows whose id is one of owned's.
func remainingRows(t *testing.T, e *env, owned map[string][]string) map[string]int {
	t.Helper()
	out := map[string]int{}
	for table, ids := range owned {
		out[table] = e.count(t, `SELECT count(*) FROM `+pgx.Identifier{table}.Sanitize()+` WHERE id::text = ANY($1)`, ids)
	}
	return out
}

// referencingCounts counts, per foreign key, the rows of the referencing table that point at
// one of the owned rows of the referenced table, keyed "table.column->referenced" (the seed
// check: after a committed deletion it is 0 by FK enforcement alone).
func referencingCounts(t *testing.T, e *env, fks [][3]string, owned map[string][]string) map[string]int {
	t.Helper()
	out := map[string]int{}
	for _, fk := range fks {
		sql := `SELECT count(*) FROM ` + pgx.Identifier{fk[0]}.Sanitize() + ` WHERE ` + pgx.Identifier{fk[1]}.Sanitize() + `::text = ANY($1)`
		out[fk[0]+"."+fk[1]+"->"+fk[2]] = e.count(t, sql, owned[fk[2]])
	}
	return out
}

// Deletion leaves no row of the account in any table that references a user or workspace
// (final review Minor 3), nor in any table that reaches one through foreign keys (spec M2c
// §3.6). Every table the foreign-key walk reaches must hold rows of each account before
// deletion (seed check: a new table fails until this test seeds it); after deletion none of the
// account's rows (by id, collected before) may remain in any table with an id column, so a
// table the deletion leaves out fails even when nothing references its rows any more.
func TestConfirmDeleteLeavesNoRowsInAnyTable(t *testing.T) {
	t.Parallel()
	e := setup(t)
	// Fixture tables tied to an account only through foreign keys below task_tag (no
	// workspace_id/user_id), unknown to ConfirmDelete: two CASCADE levels (removed with
	// task_tag, so the walk must find and seed them) and a SET NULL leaf, whose rows the
	// deletion leaves behind as orphans that only the by-id check sees.
	for _, sql := range []string{
		`CREATE TABLE fk_walk_fixture (id uuid PRIMARY KEY, task_tag_id uuid NOT NULL REFERENCES task_tag (id) ON DELETE CASCADE)`,
		`CREATE TABLE fk_walk_fixture_child (id uuid PRIMARY KEY, parent_id uuid NOT NULL REFERENCES fk_walk_fixture (id) ON DELETE CASCADE)`,
		`CREATE TABLE fk_walk_orphan (id uuid PRIMARY KEY, task_tag_id uuid REFERENCES task_tag (id) ON DELETE SET NULL)`,
	} {
		if _, err := e.pool.Exec(e.ctx, sql); err != nil {
			t.Fatal(err)
		}
	}
	ada := e.signUp(t, "ada@example.com")
	bob := e.signUp(t, "bob@example.com")
	for i, r := range []account.Result{ada, bob} {
		fillAccount(t, e, r, fmt.Sprint(i+1))
		seedNested(t, e, r)
		seedTags(t, e, r)
		seedAttachments(t, e, r)
		seedImports(t, e, r)
		seedCalendars(t, e, r)
		seedBilling(t, e, r)
		seedAssistants(t, e, r)
		for _, sql := range []string{
			`INSERT INTO fk_walk_fixture (id, task_tag_id) SELECT gen_random_uuid(), id FROM task_tag WHERE workspace_id = $1`,
			`INSERT INTO fk_walk_fixture_child (id, parent_id) SELECT gen_random_uuid(), f.id FROM fk_walk_fixture f
				JOIN task_tag l ON l.id = f.task_tag_id WHERE l.workspace_id = $1`,
			`INSERT INTO fk_walk_orphan (id, task_tag_id) SELECT gen_random_uuid(), id FROM task_tag WHERE workspace_id = $1`,
		} {
			if _, err := e.pool.Exec(e.ctx, sql, r.Me.WorkspaceID); err != nil {
				t.Fatal(err)
			}
		}
	}
	cols := userRefColumns(t, e)
	for _, want := range []string{"changes.workspace_id", "list.workspace_id", "member.user_id", "session.user_id", "auth_handoff.user_id", "workspace.owner_id", "user_settings.workspace_id", "user_settings.user_id"} {
		found := false
		for _, c := range cols {
			found = found || c[0]+"."+c[1] == want
		}
		if !found {
			t.Fatalf("information_schema query missed %s (got %v)", want, cols)
		}
	}
	covered := []string{"app_user"}
	for _, c := range cols {
		covered = append(covered, c[0])
	}
	fks := fkReferencing(t, e, covered)
	for _, want := range [][3]string{{"task_tag", "task_id", "task"}, {"task", "parent_task_id", "task"},
		{"fk_walk_fixture", "task_tag_id", "task_tag"}, {"fk_walk_fixture_child", "parent_id", "fk_walk_fixture"},
		{"fk_walk_orphan", "task_tag_id", "task_tag"}} {
		found := false
		for _, fk := range fks {
			found = found || fk == want
		}
		if !found {
			t.Fatalf("foreign key walk missed %v (got %v)", want, fks)
		}
	}
	hasID := idTables(t, e)
	owned := map[string]map[string][]string{}
	for _, r := range []account.Result{ada, bob} {
		for col, n := range userRowCounts(t, e, cols, r) {
			if n == 0 {
				t.Fatalf("seed: %s has no row of %s; seed the new table in this test", col, r.Me.Email)
			}
		}
		owned[r.Me.Email] = ownedIDs(t, e, cols, fks, hasID, r)
		for fk, n := range referencingCounts(t, e, fks, owned[r.Me.Email]) {
			if n == 0 {
				t.Fatalf("seed: %s has no row of %s; seed the new table in this test", fk, r.Me.Email)
			}
		}
	}
	bobBefore := userRowCounts(t, e, cols, bob)

	if err := e.svc.RequestDelete(e.ctx, ada.Me.UserID); err != nil {
		t.Fatal(err)
	}
	if err := e.svc.ConfirmDelete(e.ctx, ada.Me.UserID, e.mail.code(t)); err != nil {
		t.Fatal(err)
	}
	for col, n := range userRowCounts(t, e, cols, ada) {
		if n != 0 {
			t.Errorf("%s still holds %d rows of the deleted account", col, n)
		}
	}
	for col, n := range userRowCounts(t, e, cols, bob) {
		if n != bobBefore[col] {
			t.Errorf("%s: other account has %d rows, had %d", col, n, bobBefore[col])
		}
	}
	// The SET NULL fixture proves the by-id check: ConfirmDelete leaves its rows behind,
	// unreferenced and without workspace_id, and only this check sees them.
	adaOwned := owned[ada.Me.Email]
	if n, want := remainingRows(t, e, adaOwned)["fk_walk_orphan"], len(adaOwned["fk_walk_orphan"]); n != want || want == 0 {
		t.Fatalf("by-id check: fk_walk_orphan left %d of %d rows; it must see what the deletion leaves out", n, want)
	}
	// A deletion that knows the table removes them; then nothing of the account may remain.
	if _, err := e.pool.Exec(e.ctx, `DELETE FROM fk_walk_orphan WHERE id::text = ANY($1)`, adaOwned["fk_walk_orphan"]); err != nil {
		t.Fatal(err)
	}
	for table, n := range remainingRows(t, e, adaOwned) {
		if n != 0 {
			t.Errorf("%s still holds %d rows of the deleted account", table, n)
		}
	}
	for table, n := range remainingRows(t, e, owned[bob.Me.Email]) {
		if want := len(owned[bob.Me.Email][table]); n != want {
			t.Errorf("%s: other account has %d of its %d rows", table, n, want)
		}
	}
}

// Account deletion enqueues the workspace's object prefix in the deletion outbox (M5d A10), at
// once and two hours later, and removes every attachment and reference row of the account.
func TestConfirmDeleteEnqueuesBlobPrefix(t *testing.T) {
	t.Parallel()
	e := setup(t)
	ada, bob := e.signUp(t, "ada@example.com"), e.signUp(t, "bob@example.com")
	for i, r := range []account.Result{ada, bob} {
		fillAccount(t, e, r, fmt.Sprint(i+1))
		seedAttachments(t, e, r)
	}
	if err := e.svc.RequestDelete(e.ctx, ada.Me.UserID); err != nil {
		t.Fatal(err)
	}
	if err := e.svc.ConfirmDelete(e.ctx, ada.Me.UserID, e.mail.code(t)); err != nil {
		t.Fatal(err)
	}
	prefix := "ws/" + ada.Me.WorkspaceID.String() + "/"
	if n := e.count(t, `SELECT count(*) FROM blob_deletion WHERE prefix = $1 AND attempts = 0 AND last_error = ''`, prefix); n != 2 {
		t.Fatalf("blob_deletion rows of %s: %d, want 2", prefix, n)
	}
	if n := e.count(t, `SELECT count(*) FROM blob_deletion WHERE prefix = $1 AND not_before = (SELECT min(not_before) FROM blob_deletion WHERE prefix = $1) + interval '2 hours'`, prefix); n != 1 {
		t.Fatalf("the second pass of %s is not two hours after the first", prefix)
	}
	if n := e.count(t, `SELECT count(*) FROM blob_deletion WHERE prefix <> $1`, prefix); n != 0 {
		t.Fatalf("blob_deletion holds %d rows of other prefixes", n)
	}
	for _, table := range []string{"attachment", "attachment_ref"} {
		if n := e.count(t, `SELECT count(*) FROM `+table+` WHERE workspace_id = $1`, ada.Me.WorkspaceID); n != 0 {
			t.Fatalf("%s still holds %d rows of the deleted account", table, n)
		}
		if n := e.count(t, `SELECT count(*) FROM `+table+` WHERE workspace_id = $1`, bob.Me.WorkspaceID); n == 0 {
			t.Fatalf("%s lost the other account's rows", table)
		}
	}
}

// Account deletion removes the account's billing rows but keeps its purchases, unlinked (user_id NULL): the Founding
// Lifetime ladder counts sales, and a deleted account does not undo one (billing spec §5.11).
func TestConfirmDeleteKeepsPurchasesUnlinked(t *testing.T) {
	t.Parallel()
	e := setup(t)
	ada, bob := e.signUp(t, "ada@example.com"), e.signUp(t, "bob@example.com")
	for i, r := range []account.Result{ada, bob} {
		fillAccount(t, e, r, fmt.Sprint(i+1))
		seedBilling(t, e, r)
	}
	if err := e.svc.RequestDelete(e.ctx, ada.Me.UserID); err != nil {
		t.Fatal(err)
	}
	if err := e.svc.ConfirmDelete(e.ctx, ada.Me.UserID, e.mail.code(t)); err != nil {
		t.Fatal(err)
	}
	if n := e.count(t, `SELECT count(*) FROM billing_purchase WHERE product = 'lifetime' AND status = 'paid'`); n != 2 {
		t.Fatalf("paid lifetime purchases after the deletion: %d, want 2 (the ladder's count unchanged)", n)
	}
	if n := e.count(t, `SELECT count(*) FROM billing_purchase WHERE paddle_transaction_id = 'txn_' || $1::uuid::text AND user_id IS NULL`, ada.Me.UserID); n != 1 {
		t.Fatalf("the deleted account's purchase unlinked: %d rows, want 1", n)
	}
	for _, table := range []string{"entitlement", "billing_account", "billing_subscription", "lifecycle_mail", "weekly_report"} {
		if n := e.count(t, `SELECT count(*) FROM `+table+` WHERE user_id = $1`, ada.Me.UserID); n != 0 {
			t.Errorf("%s still holds %d rows of the deleted account", table, n)
		}
		if n := e.count(t, `SELECT count(*) FROM `+table+` WHERE user_id = $1`, bob.Me.UserID); n != 1 {
			t.Errorf("%s: the other account has %d rows, want 1", table, n)
		}
	}
}

// Account deletion queues the account's billed Paddle subscriptions (active, trialing, past_due, paused) for an
// immediate cancel at Paddle, in its transaction (billing drains the outbox after the commit); a canceled one and the
// other account's stay out.
func TestConfirmDeleteQueuesSubscriptionCancels(t *testing.T) {
	t.Parallel()
	e := setup(t)
	ada, bob := e.signUp(t, "ada@example.com"), e.signUp(t, "bob@example.com")
	for i, r := range []account.Result{ada, bob} {
		fillAccount(t, e, r, fmt.Sprint(i+1))
		seedBilling(t, e, r) // one canceled subscription each
		for _, st := range []string{"active", "trialing", "past_due", "paused"} {
			if _, err := e.pool.Exec(e.ctx, `INSERT INTO billing_subscription (paddle_subscription_id, user_id, product, status, period_ends_at, last_event_at)
				VALUES ('sub_' || $2 || '_' || $1::uuid::text, $1::uuid, 'pro-monthly', $2, now(), now())`, r.Me.UserID, st); err != nil {
				t.Fatal(err)
			}
		}
	}
	if err := e.svc.RequestDelete(e.ctx, ada.Me.UserID); err != nil {
		t.Fatal(err)
	}
	if err := e.svc.ConfirmDelete(e.ctx, ada.Me.UserID, e.mail.code(t)); err != nil {
		t.Fatal(err)
	}
	if n := e.count(t, `SELECT count(*) FROM billing_cancel_outbox`); n != 4 {
		t.Fatalf("billing_cancel_outbox rows: %d, want 4", n)
	}
	for _, st := range []string{"active", "trialing", "past_due", "paused"} {
		if n := e.count(t, `SELECT count(*) FROM billing_cancel_outbox WHERE paddle_subscription_id = 'sub_' || $2 || '_' || $1::uuid::text AND attempts = 0`,
			ada.Me.UserID, st); n != 1 {
			t.Errorf("the %s subscription is not queued", st)
		}
	}
	if n := e.count(t, `SELECT count(*) FROM billing_subscription WHERE user_id = $1`, ada.Me.UserID); n != 0 {
		t.Fatalf("the deleted account still has %d subscriptions", n)
	}
}

// Account deletion (external calendars, spec 2026-11-27 §5.7, ADR 0045) queues the user's calendar
// refresh tokens for revocation at the provider and removes every calendar row of the account.
func TestConfirmDeleteRevokesCalendarTokens(t *testing.T) {
	t.Parallel()
	e := setup(t)
	ada, bob := e.signUp(t, "ada@example.com"), e.signUp(t, "bob@example.com")
	for i, r := range []account.Result{ada, bob} {
		fillAccount(t, e, r, fmt.Sprint(i+1))
		seedCalendars(t, e, r)
	}
	if err := e.svc.RequestDelete(e.ctx, ada.Me.UserID); err != nil {
		t.Fatal(err)
	}
	if err := e.svc.ConfirmDelete(e.ctx, ada.Me.UserID, e.mail.code(t)); err != nil {
		t.Fatal(err)
	}
	if n := e.count(t, `SELECT count(*) FROM calendar_revocation`); n != 1 {
		t.Fatalf("calendar_revocation rows: %d, want 1", n)
	}
	if n := e.count(t, `SELECT count(*) FROM calendar_revocation WHERE provider = 'google' AND token_key_id = 'k1'
		AND refresh_token = decode(md5($1::uuid::text), 'hex') AND attempts = 0`, ada.Me.UserID); n != 1 {
		t.Fatal("the revocation row does not hold the deleted user's token")
	}
	for _, table := range []string{"calendar_account", "external_calendar", "external_event", "calendar_job", "calendar_connect"} {
		if n := e.count(t, `SELECT count(*) FROM `+table+` WHERE workspace_id = $1`, ada.Me.WorkspaceID); n != 0 {
			t.Fatalf("%s still holds %d rows of the deleted account", table, n)
		}
		if n := e.count(t, `SELECT count(*) FROM `+table+` WHERE workspace_id = $1`, bob.Me.WorkspaceID); n == 0 {
			t.Fatalf("%s lost the other account's rows", table)
		}
	}
	for _, table := range []string{"calendar_account_secret", "external_calendar_source", "calendar_source_event"} {
		if n := e.count(t, `SELECT count(*) FROM `+table); n != 1 {
			t.Fatalf("%s rows: %d, want bob's 1", table, n)
		}
	}
}

func TestMailFailure(t *testing.T) {
	t.Parallel()
	e := setup(t)
	e.mail.setFail(true)
	if err := e.svc.SignUp(e.ctx, "ada@example.com", pw); !errors.Is(err, account.ErrMailFailed) {
		t.Fatalf("err = %v, want ErrMailFailed", err)
	}
	if n := e.count(t, `SELECT count(*) FROM email_token`); n != 0 {
		t.Fatalf("tokens after a failed send = %d", n)
	}
	e.mail.setFail(false)
	if err := e.svc.SignUp(e.ctx, "ada@example.com", pw); err != nil {
		t.Fatalf("immediate retry: %v", err)
	}
}

func TestMailFailureOnNotice(t *testing.T) {
	t.Parallel()
	e := setup(t)
	e.signUp(t, "ada@example.com")
	e.mail.setFail(true)
	if err := e.svc.SignUp(e.ctx, "ada@example.com", pw); !errors.Is(err, account.ErrMailFailed) {
		t.Fatalf("notice failure = %v, want ErrMailFailed (same as a code email)", err)
	}
	if n := e.count(t, `SELECT count(*) FROM email_token`); n != 0 {
		t.Fatalf("tokens after a failed notice = %d", n)
	}
	e.mail.setFail(false)
	if err := e.svc.SignUp(e.ctx, "ada@example.com", pw); err != nil {
		t.Fatalf("immediate retry: %v", err)
	}
}

// A reset's mail failure looks the same for a known and an unknown email (ruling R29).
func TestMailFailureOnReset(t *testing.T) {
	t.Parallel()
	e := setup(t)
	e.signUp(t, "ada@example.com")
	e.mail.setFail(true)
	for _, email := range []string{"ada@example.com", "nobody@example.com"} {
		if err := e.svc.RequestReset(e.ctx, email); !errors.Is(err, account.ErrMailFailed) {
			t.Fatalf("reset for %s with mail down = %v, want ErrMailFailed", email, err)
		}
	}
	if n := e.count(t, `SELECT count(*) FROM email_token`); n != 0 {
		t.Fatalf("tokens after failed sends = %d", n)
	}
	e.mail.setFail(false)
	for _, email := range []string{"ada@example.com", "nobody@example.com"} {
		if err := e.svc.RequestReset(e.ctx, email); err != nil {
			t.Fatalf("immediate retry for %s: %v", email, err)
		}
	}
}

// burnCode spends five wrong attempts on the current code of (email, p) through verify and
// checks that only the fifth burns it.
func (e *env) burnCode(t *testing.T, email string, p emailcode.Purpose, verify func(code string) error) {
	t.Helper()
	wrong := e.wrongCode(t, email, p)
	for i := 1; i <= emailcode.MaxAttempts; i++ {
		err := verify(wrong)
		want := emailcode.ErrInvalid
		if i == emailcode.MaxAttempts {
			want = emailcode.ErrExpired
		}
		if !errors.Is(err, want) {
			t.Fatalf("wrong attempt %d = %v, want %v", i, err, want)
		}
	}
}

// Three burned codes per email and purpose in 24 h, then new codes are refused (ruling R30).
// A taken email (sign-up) and an unknown one (reset) hit the cap exactly like the others.
func TestBurnedCodesCapped(t *testing.T) {
	t.Parallel()
	e := setup(t)
	ada := e.signUp(t, "ada@example.com")
	cases := []struct {
		name    string
		email   string
		purpose emailcode.Purpose
		request func() error
		verify  func(code string) error
	}{
		{"signup free", "bob@example.com", emailcode.Signup,
			func() error { return e.svc.SignUp(e.ctx, "bob@example.com", pw) },
			func(c string) error {
				_, err := e.svc.VerifySignUp(e.ctx, "bob@example.com", c, attribution.Touch{})
				return err
			}},
		{"signup taken", "ada@example.com", emailcode.Signup,
			func() error { return e.svc.SignUp(e.ctx, "ada@example.com", pw) },
			func(c string) error {
				_, err := e.svc.VerifySignUp(e.ctx, "ada@example.com", c, attribution.Touch{})
				return err
			}},
		{"reset known", "ada@example.com", emailcode.Reset,
			func() error { return e.svc.RequestReset(e.ctx, "ada@example.com") },
			func(c string) error { _, err := e.svc.ConfirmReset(e.ctx, "ada@example.com", c, pw); return err }},
		{"reset unknown", "nobody@example.com", emailcode.Reset,
			func() error { return e.svc.RequestReset(e.ctx, "nobody@example.com") },
			func(c string) error { _, err := e.svc.ConfirmReset(e.ctx, "nobody@example.com", c, pw); return err }},
		{"delete", "ada@example.com", emailcode.Delete,
			func() error { return e.svc.RequestDelete(e.ctx, ada.Me.UserID) },
			func(c string) error { return e.svc.ConfirmDelete(e.ctx, ada.Me.UserID, c) }},
	}
	for _, c := range cases {
		for i := 0; i < 3; i++ {
			e.clk.advance(time.Hour) // past the code-email limits
			if err := c.request(); err != nil {
				t.Fatalf("%s: request %d: %v", c.name, i+1, err)
			}
			e.burnCode(t, c.email, c.purpose, c.verify)
		}
		e.clk.advance(time.Hour)
		err := c.request()
		wantRateLimited(t, err, 24*time.Hour)
		var rl *account.RateLimitedError
		if errors.As(err, &rl) && rl.RetryAfter <= time.Hour {
			t.Fatalf("%s: RetryAfter = %v, want hours (a burn must age out)", c.name, rl.RetryAfter)
		}
		e.clk.advance(rl.RetryAfter)
		if err := c.request(); err != nil {
			t.Fatalf("%s: request after RetryAfter: %v", c.name, err)
		}
	}
	// Burns of one purpose do not cap another: a fresh email's reset still works.
	e.clk.advance(time.Hour)
	if err := e.svc.RequestReset(e.ctx, "bob@example.com"); err != nil {
		t.Fatalf("other purpose capped: %v", err)
	}
}

func TestCodeEmailLimits(t *testing.T) {
	t.Parallel()
	e := setup(t)
	if err := e.svc.SignUp(e.ctx, "ada@example.com", pw); err != nil {
		t.Fatal(err)
	}
	e.clk.advance(10 * time.Second)
	wantRateLimited(t, e.svc.SignUp(e.ctx, "Ada@Example.com", pw), time.Minute)
	// The budget is per email, shared by every purpose.
	wantRateLimited(t, e.svc.RequestReset(e.ctx, "ada@example.com"), time.Minute)
	if err := e.svc.SignUp(e.ctx, "bob@example.com", pw); err != nil {
		t.Fatalf("other email: %v", err)
	}
	// 5 per hour: after four more (one per minute) the sixth is refused for longer than a minute.
	for i := 0; i < 4; i++ {
		e.clk.advance(time.Minute)
		if err := e.svc.SignUp(e.ctx, "ada@example.com", pw); err != nil {
			t.Fatalf("send %d: %v", i+2, err)
		}
	}
	e.clk.advance(time.Minute)
	err := e.svc.SignUp(e.ctx, "ada@example.com", pw)
	var rl *account.RateLimitedError
	if !errors.As(err, &rl) || rl.RetryAfter <= time.Minute {
		t.Fatalf("sixth send in an hour = %v, want *RateLimitedError beyond a minute", err)
	}
}

const (
	assistantVerifier = "dBjftJeZ4CVP-mJ92K9ehRrj2yHqJR3w1vB6kQ4Q2iY.~_"
	assistantClient   = "https://claude.ai/oauth/mcp-oauth-client-metadata"
	assistantRedirect = "https://claude.ai/api/mcp/auth_callback"
)

// connectAssistant runs the whole connect flow for r's account and returns the grant's tokens.
func connectAssistant(t *testing.T, e *env, r account.Result) grant.Tokens {
	t.Helper()
	ch := sha256.Sum256([]byte(assistantVerifier))
	id, err := e.grants.CreateRequest(e.ctx, grant.Request{ClientID: assistantClient, RedirectURI: assistantRedirect, State: "s",
		Resource: "https://todopia.app/mcp", Challenge: ch[:], Scopes: []grant.Scope{grant.ScopeRead, grant.ScopeWrite}})
	if err != nil {
		t.Fatal(err)
	}
	code, _, err := e.grants.Approve(e.ctx, id, grant.Approval{User: r.Me.UserID, Workspace: r.Me.WorkspaceID, ClientName: "Claude", Hosted: true, Write: true})
	if err != nil {
		t.Fatal(err)
	}
	tok, _, err := e.grants.Exchange(e.ctx, code, assistantVerifier, assistantClient, assistantRedirect)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := e.grants.Verify(e.ctx, tok.Access); err != nil {
		t.Fatalf("grant must verify before: %v", err)
	}
	return tok
}

func wantDisconnected(t *testing.T, e *env, tok grant.Tokens) {
	t.Helper()
	if _, err := e.grants.Verify(e.ctx, tok.Access); !errors.Is(err, grant.ErrInvalidToken) {
		t.Fatalf("Verify after = %v, want ErrInvalidToken", err)
	}
}

func TestSignOutAllRevokesGrants(t *testing.T) {
	t.Parallel()
	e := setup(t)
	r := e.signUp(t, "ada@example.com")
	tok := connectAssistant(t, e, r)
	if err := e.svc.SignOutAll(e.ctx, r.Me.UserID); err != nil {
		t.Fatal(err)
	}
	wantDisconnected(t, e, tok)
}

func TestChangePasswordRevokesGrants(t *testing.T) {
	t.Parallel()
	e := setup(t)
	r := e.signUp(t, "ada@example.com")
	tok := connectAssistant(t, e, r)
	cur := session.Info{UserID: r.Me.UserID, TokenHash: hashOf(r.Token)}
	if err := e.svc.ChangePassword(e.ctx, cur, pw, "a brand new password"); err != nil {
		t.Fatal(err)
	}
	wantDisconnected(t, e, tok)
}

func TestConfirmResetRevokesGrants(t *testing.T) {
	t.Parallel()
	e := setup(t)
	r := e.signUp(t, "ada@example.com")
	tok := connectAssistant(t, e, r)
	if err := e.svc.RequestReset(e.ctx, "ada@example.com"); err != nil {
		t.Fatal(err)
	}
	if _, err := e.svc.ConfirmReset(e.ctx, "ada@example.com", e.mail.code(t), "a brand new password"); err != nil {
		t.Fatal(err)
	}
	wantDisconnected(t, e, tok)
}

// seedAssistants gives r's account an assistant connection (grant, two tokens), a code not yet exchanged, and an
// action the assistant took through that grant.
func seedAssistants(t *testing.T, e *env, r account.Result) {
	t.Helper()
	connectAssistant(t, e, r)
	for _, st := range []struct {
		sql  string
		args []any
	}{
		{`INSERT INTO assistant_code (id, hash, user_id, workspace_id, client_id, client_name, hosted, scopes, redirect_uri, challenge, expires_at)
			VALUES (gen_random_uuid(), decode(md5($1::uuid::text), 'hex'), $1, $2, 'c', 'Claude', true, '{tasks:read}', 'https://x/cb', '\x00', now() + interval '1 minute')`, []any{r.Me.UserID, r.Me.WorkspaceID}},
		{`INSERT INTO assistant_action (id, user_id, workspace_id, grant_id, client_id, client_name, tool, summary, titles, steps, created_at)
			SELECT gen_random_uuid(), $1, $2, g.id, g.client_id, g.client_name, 'add_tasks', 'Created 1 task', '{t}', '[]', now()
			FROM assistant_grant g WHERE g.user_id = $1`, []any{r.Me.UserID, r.Me.WorkspaceID}},
	} {
		if _, err := e.pool.Exec(e.ctx, st.sql, st.args...); err != nil {
			t.Fatalf("%s: %v", st.sql, err)
		}
	}
}
