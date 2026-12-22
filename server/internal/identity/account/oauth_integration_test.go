//go:build integration

package account_test

import (
	"errors"
	"strings"
	"sync"
	"testing"

	"github.com/google/uuid"

	"todopia/server/internal/identity/account"
	"todopia/server/internal/identity/attribution"
	"todopia/server/internal/identity/oauth"
	"todopia/server/internal/identity/session"
)

func claims(subject, email string) oauth.Claims { return oauth.Claims{Subject: subject, Email: email} }

func (e *env) oauthSignIn(t *testing.T, provider string, c oauth.Claims) account.Result {
	t.Helper()
	r, err := e.svc.OAuthSignIn(e.ctx, provider, c, attribution.Touch{})
	if err != nil {
		t.Fatalf("OAuthSignIn(%s): %v", provider, err)
	}
	return r
}

func TestOAuthSignInCreatesAccount(t *testing.T) {
	t.Parallel()
	e := setup(t)
	r := e.oauthSignIn(t, "google", claims("g-1", "ada@example.com"))
	if r.Token == "" || r.Me.Email != "ada@example.com" || r.Me.HasPassword {
		t.Fatalf("result = %+v, want a session for a password-less ada@example.com", r)
	}
	if len(r.Me.Providers) != 1 || r.Me.Providers[0] != "google" {
		t.Fatalf("Providers = %v, want [google]", r.Me.Providers)
	}
	if e.count(t, `SELECT count(*) FROM app_user WHERE id = $1 AND password_hash IS NULL`, r.Me.UserID) != 1 ||
		e.count(t, `SELECT count(*) FROM oauth_identity WHERE provider = 'google' AND subject = 'g-1' AND user_id = $1 AND email = 'ada@example.com'`, r.Me.UserID) != 1 ||
		e.count(t, `SELECT count(*) FROM workspace WHERE id = $1 AND owner_id = $2`, r.Me.WorkspaceID, r.Me.UserID) != 1 ||
		e.count(t, `SELECT count(*) FROM session WHERE token_hash = $1 AND user_id = $2`, hashOf(r.Token), r.Me.UserID) != 1 {
		t.Fatal("OAuthSignIn must create the user (no password), identity, personal workspace and session")
	}
}

func TestOAuthSignInExistingIdentity(t *testing.T) {
	t.Parallel()
	e := setup(t)
	first := e.oauthSignIn(t, "github", claims("42", "ada@example.com"))
	// The provider email changed since linking: the identity still wins.
	second := e.oauthSignIn(t, "github", claims("42", "ada.new@example.com"))
	if second.Me.UserID != first.Me.UserID || second.Me.Email != "ada@example.com" {
		t.Fatalf("second = %+v, want the same user as %+v", second.Me, first.Me)
	}
	if second.Token == first.Token {
		t.Fatal("each sign-in must get its own session")
	}
	if e.count(t, `SELECT count(*) FROM app_user`) != 1 || e.count(t, `SELECT count(*) FROM oauth_identity`) != 1 ||
		e.count(t, `SELECT count(*) FROM workspace`) != 1 || e.count(t, `SELECT count(*) FROM session`) != 2 {
		t.Fatal("a repeat sign-in must add a session only")
	}
}

func TestOAuthSignInLinksVerifiedEmailOfExistingUser(t *testing.T) {
	t.Parallel()
	e := setup(t)
	ada := e.signUp(t, "ada@example.com")
	r := e.oauthSignIn(t, "google", claims("g-1", "ada@example.com"))
	if r.Me.UserID != ada.Me.UserID || !r.Me.HasPassword || len(r.Me.Providers) != 1 || r.Me.Providers[0] != "google" {
		t.Fatalf("Me = %+v, want ada's account with google linked and her password kept", r.Me)
	}
	if e.count(t, `SELECT count(*) FROM app_user`) != 1 || e.count(t, `SELECT count(*) FROM workspace`) != 1 ||
		e.count(t, `SELECT count(*) FROM oauth_identity WHERE user_id = $1`, ada.Me.UserID) != 1 {
		t.Fatal("linking by email must add the identity only")
	}
	// The password still works.
	if _, err := e.svc.SignIn(e.ctx, "ada@example.com", pw); err != nil {
		t.Fatalf("SignIn after linking: %v", err)
	}
}

func TestOAuthSignInWhilePendingSignUp(t *testing.T) {
	t.Parallel()
	e := setup(t)
	if err := e.svc.SignUp(e.ctx, "ada@example.com", pw); err != nil {
		t.Fatal(err)
	}
	code := e.mail.code(t)
	r := e.oauthSignIn(t, "google", claims("g-1", "ada@example.com"))
	if r.Me.HasPassword {
		t.Fatal("the OAuth account must not inherit the pending password")
	}
	if _, err := e.svc.VerifySignUp(e.ctx, "ada@example.com", code, attribution.Touch{}); !errors.Is(err, account.ErrAccountExists) {
		t.Fatalf("VerifySignUp err = %v, want ErrAccountExists", err)
	}
	if e.count(t, `SELECT count(*) FROM app_user`) != 1 || e.count(t, `SELECT count(*) FROM email_token`) != 0 {
		t.Fatal("one account, and the spent sign-up token gone")
	}
}

func TestOAuthSignInOneEmailTwoProviders(t *testing.T) {
	t.Parallel()
	e := setup(t)
	a := e.oauthSignIn(t, "google", claims("g-1", "ada@example.com"))
	b := e.oauthSignIn(t, "github", claims("42", "ada@example.com"))
	if a.Me.UserID != b.Me.UserID || len(b.Me.Providers) != 2 || b.Me.Providers[0] != "github" || b.Me.Providers[1] != "google" {
		t.Fatalf("second provider: %+v, want one user with [github google]", b.Me)
	}
}

func TestOAuthRejectsBadInput(t *testing.T) {
	t.Parallel()
	e := setup(t)
	ada := e.oauthSignIn(t, "google", claims("g-1", "ada@example.com"))
	for _, p := range []string{"", "facebook", "Google", "google "} {
		if _, err := e.svc.OAuthSignIn(e.ctx, p, claims("x", "bob@example.com"), attribution.Touch{}); !errors.Is(err, account.ErrUnknownProvider) {
			t.Errorf("OAuthSignIn(%q) err = %v, want ErrUnknownProvider", p, err)
		}
		if err := e.svc.OAuthLink(e.ctx, ada.Me.UserID, p, claims("x", "bob@example.com")); !errors.Is(err, account.ErrUnknownProvider) {
			t.Errorf("OAuthLink(%q) err = %v, want ErrUnknownProvider", p, err)
		}
		if err := e.svc.Unlink(e.ctx, ada.Me.UserID, p); !errors.Is(err, account.ErrUnknownProvider) {
			t.Errorf("Unlink(%q) err = %v, want ErrUnknownProvider", p, err)
		}
	}
	if _, err := e.svc.OAuthSignIn(e.ctx, "google", claims("", "bob@example.com"), attribution.Touch{}); !errors.Is(err, account.ErrInvalidClaims) {
		t.Errorf("empty subject err = %v, want ErrInvalidClaims", err)
	}
	for _, em := range []string{"", "not an email", "Bob <bob@example.com>"} {
		if _, err := e.svc.OAuthSignIn(e.ctx, "github", claims("7", em), attribution.Touch{}); !errors.Is(err, account.ErrInvalidClaims) {
			t.Errorf("OAuthSignIn email %q err = %v, want ErrInvalidClaims", em, err)
		}
	}
	if e.count(t, `SELECT count(*) FROM app_user`) != 1 || e.count(t, `SELECT count(*) FROM oauth_identity`) != 1 {
		t.Fatal("rejected input must create nothing")
	}
}

func TestOAuthSignInConcurrentNewIdentity(t *testing.T) {
	t.Parallel()
	e := setup(t)
	const n = 8
	ids := make([]uuid.UUID, n)
	errs := make([]error, n)
	var wg sync.WaitGroup
	for i := range n {
		wg.Add(1)
		go func() {
			defer wg.Done()
			r, err := e.svc.OAuthSignIn(e.ctx, "google", claims("g-1", "ada@example.com"), attribution.Touch{})
			ids[i], errs[i] = r.Me.UserID, err
		}()
	}
	wg.Wait()
	for i := range n {
		if errs[i] != nil || ids[i] != ids[0] {
			t.Fatalf("call %d: user %v err %v, want the one user %v", i, ids[i], errs[i], ids[0])
		}
	}
	if e.count(t, `SELECT count(*) FROM app_user`) != 1 || e.count(t, `SELECT count(*) FROM oauth_identity`) != 1 ||
		e.count(t, `SELECT count(*) FROM workspace`) != 1 {
		t.Fatal("racing sign-ins must yield one user, one workspace, one identity")
	}
}

func TestOAuthSignInConcurrentSameEmailTwoProviders(t *testing.T) {
	t.Parallel()
	e := setup(t)
	var wg sync.WaitGroup
	errs := make([]error, 2)
	for i, p := range []struct{ provider, subject string }{{"google", "g-1"}, {"github", "42"}} {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_, errs[i] = e.svc.OAuthSignIn(e.ctx, p.provider, claims(p.subject, "ada@example.com"), attribution.Touch{})
		}()
	}
	wg.Wait()
	if errs[0] != nil || errs[1] != nil {
		t.Fatalf("errs = %v", errs)
	}
	if e.count(t, `SELECT count(*) FROM app_user`) != 1 || e.count(t, `SELECT count(*) FROM oauth_identity`) != 2 ||
		e.count(t, `SELECT count(*) FROM workspace`) != 1 {
		t.Fatal("racing providers with one email must end in one user with two identities")
	}
}

func TestOAuthSignInConcurrentLinkByEmail(t *testing.T) {
	t.Parallel()
	e := setup(t)
	ada := e.signUp(t, "ada@example.com")
	const n = 8
	errs := make([]error, n)
	var wg sync.WaitGroup
	for i := range n {
		wg.Add(1)
		go func() {
			defer wg.Done()
			r, err := e.svc.OAuthSignIn(e.ctx, "google", claims("g-1", "ada@example.com"), attribution.Touch{})
			if err == nil && r.Me.UserID != ada.Me.UserID {
				err = errors.New("signed in as another user")
			}
			errs[i] = err
		}()
	}
	wg.Wait()
	for i, err := range errs {
		if err != nil {
			t.Fatalf("call %d: %v", i, err)
		}
	}
	if e.count(t, `SELECT count(*) FROM oauth_identity`) != 1 {
		t.Fatal("racing links of one identity must produce one identity")
	}
}

func TestOAuthLink(t *testing.T) {
	t.Parallel()
	e := setup(t)
	ada := e.signUp(t, "ada@example.com")
	bob := e.signUp(t, "bob@example.com")

	// Free identity: linked (the provider email need not match the account email).
	if err := e.svc.OAuthLink(e.ctx, ada.Me.UserID, "google", claims("g-1", "ada.work@example.com")); err != nil {
		t.Fatalf("link free identity: %v", err)
	}
	// Owned by self: no-op.
	if err := e.svc.OAuthLink(e.ctx, ada.Me.UserID, "google", claims("g-1", "ada.work@example.com")); err != nil {
		t.Fatalf("link own identity: %v", err)
	}
	// Owned by another user.
	if err := e.svc.OAuthLink(e.ctx, bob.Me.UserID, "google", claims("g-1", "ada.work@example.com")); !errors.Is(err, account.ErrIdentityTaken) {
		t.Fatalf("link other's identity err = %v, want ErrIdentityTaken", err)
	}
	if e.count(t, `SELECT count(*) FROM oauth_identity`) != 1 ||
		e.count(t, `SELECT count(*) FROM oauth_identity WHERE user_id = $1`, ada.Me.UserID) != 1 {
		t.Fatal("exactly ada's one identity must exist")
	}
	if e.count(t, `SELECT count(*) FROM app_user`) != 2 || e.count(t, `SELECT count(*) FROM session`) != 2 {
		t.Fatal("linking must not create users or sessions")
	}
}

func TestOAuthLinkConcurrentSameIdentity(t *testing.T) {
	t.Parallel()
	e := setup(t)
	ada := e.signUp(t, "ada@example.com")
	bob := e.signUp(t, "bob@example.com")
	errs := make([]error, 2)
	var wg sync.WaitGroup
	for i, id := range []uuid.UUID{ada.Me.UserID, bob.Me.UserID} {
		wg.Add(1)
		go func() {
			defer wg.Done()
			errs[i] = e.svc.OAuthLink(e.ctx, id, "github", claims("42", "shared@example.com"))
		}()
	}
	wg.Wait()
	ok, taken := 0, 0
	for _, err := range errs {
		switch {
		case err == nil:
			ok++
		case errors.Is(err, account.ErrIdentityTaken):
			taken++
		default:
			t.Fatalf("unexpected error %v", err)
		}
	}
	if ok != 1 || taken != 1 || e.count(t, `SELECT count(*) FROM oauth_identity`) != 1 {
		t.Fatalf("ok=%d taken=%d, want exactly one winner", ok, taken)
	}
}

func TestMeProvidersSorted(t *testing.T) {
	t.Parallel()
	e := setup(t)
	ada := e.signUp(t, "ada@example.com")
	for i, p := range []string{"linkedin", "google", "github"} {
		if err := e.svc.OAuthLink(e.ctx, ada.Me.UserID, p, claims(string(rune('a'+i)), "ada@example.com")); err != nil {
			t.Fatal(err)
		}
	}
	me, err := e.svc.Me(e.ctx, ada.Me.UserID)
	if err != nil {
		t.Fatal(err)
	}
	want := []string{"github", "google", "linkedin"}
	if len(me.Providers) != 3 || me.Providers[0] != want[0] || me.Providers[1] != want[1] || me.Providers[2] != want[2] {
		t.Fatalf("Providers = %v, want %v", me.Providers, want)
	}
}

func TestUnlink(t *testing.T) {
	t.Parallel()
	e := setup(t)

	// Only method: refused, identity kept.
	only := e.oauthSignIn(t, "google", claims("g-1", "only@example.com"))
	if err := e.svc.Unlink(e.ctx, only.Me.UserID, "google"); !errors.Is(err, account.ErrLastMethod) {
		t.Fatalf("unlink only method err = %v, want ErrLastMethod", err)
	}
	if e.count(t, `SELECT count(*) FROM oauth_identity WHERE user_id = $1`, only.Me.UserID) != 1 {
		t.Fatal("a refused unlink must keep the identity")
	}

	// A second identity makes either one removable; the last one is then protected.
	if err := e.svc.OAuthLink(e.ctx, only.Me.UserID, "github", claims("42", "only@example.com")); err != nil {
		t.Fatal(err)
	}
	if err := e.svc.Unlink(e.ctx, only.Me.UserID, "google"); err != nil {
		t.Fatalf("unlink with a second identity: %v", err)
	}
	if err := e.svc.Unlink(e.ctx, only.Me.UserID, "github"); !errors.Is(err, account.ErrLastMethod) {
		t.Fatalf("unlink last identity err = %v, want ErrLastMethod", err)
	}

	// With a password the last identity may go.
	ada := e.signUp(t, "ada@example.com")
	e.oauthSignIn(t, "google", claims("g-2", "ada@example.com"))
	if err := e.svc.Unlink(e.ctx, ada.Me.UserID, "google"); err != nil {
		t.Fatalf("unlink with a password: %v", err)
	}
	me, err := e.svc.Me(e.ctx, ada.Me.UserID)
	if err != nil || len(me.Providers) != 0 || !me.HasPassword {
		t.Fatalf("Me = %+v err %v, want password kept and no providers", me, err)
	}
	// Unlinking what is not linked changes nothing.
	if err := e.svc.Unlink(e.ctx, ada.Me.UserID, "linkedin"); err != nil {
		t.Fatalf("unlink of an unlinked provider: %v", err)
	}
	// Another user's identity is untouched by ada's unlink.
	if e.count(t, `SELECT count(*) FROM oauth_identity WHERE user_id = $1`, only.Me.UserID) != 1 {
		t.Fatal("unlink touched another user's identity")
	}
}

// Two concurrent unlinks of an OAuth-only account's last two identities must not both
// succeed: the user row lock serializes the check and the delete.
func TestUnlinkConcurrentLastTwo(t *testing.T) {
	t.Parallel()
	e := setup(t)
	for round := range 15 {
		email := "race" + string(rune('a'+round)) + "@example.com"
		u := e.oauthSignIn(t, "google", claims("g-"+email, email))
		if err := e.svc.OAuthLink(e.ctx, u.Me.UserID, "github", claims("gh-"+email, email)); err != nil {
			t.Fatal(err)
		}
		errs := make([]error, 2)
		start := make(chan struct{})
		var wg sync.WaitGroup
		for i, p := range []string{"google", "github"} {
			wg.Add(1)
			go func() {
				defer wg.Done()
				<-start
				errs[i] = e.svc.Unlink(e.ctx, u.Me.UserID, p)
			}()
		}
		close(start)
		wg.Wait()
		ok, last := 0, 0
		for _, err := range errs {
			switch {
			case err == nil:
				ok++
			case errors.Is(err, account.ErrLastMethod):
				last++
			default:
				t.Fatalf("round %d: unexpected error %v", round, err)
			}
		}
		if ok != 1 || last != 1 || e.count(t, `SELECT count(*) FROM oauth_identity WHERE user_id = $1`, u.Me.UserID) != 1 {
			t.Fatalf("round %d: ok=%d last=%d, want one unlink and one ErrLastMethod leaving one identity", round, ok, last)
		}
	}
}

// R12: one identity per provider per user.
func TestOAuthLinkSecondSubjectOfProvider(t *testing.T) {
	t.Parallel()
	e := setup(t)
	ada := e.signUp(t, "ada@example.com")
	if err := e.svc.OAuthLink(e.ctx, ada.Me.UserID, "github", claims("42", "ada@example.com")); err != nil {
		t.Fatal(err)
	}
	if err := e.svc.OAuthLink(e.ctx, ada.Me.UserID, "github", claims("43", "ada@example.com")); !errors.Is(err, account.ErrIdentityTaken) {
		t.Fatalf("second github subject err = %v, want ErrIdentityTaken", err)
	}
	// Re-linking the same subject stays a no-op; another provider is fine.
	if err := e.svc.OAuthLink(e.ctx, ada.Me.UserID, "github", claims("42", "ada@example.com")); err != nil {
		t.Fatalf("relink same subject: %v", err)
	}
	if err := e.svc.OAuthLink(e.ctx, ada.Me.UserID, "google", claims("43", "ada@example.com")); err != nil {
		t.Fatalf("same subject string at another provider: %v", err)
	}
	if e.count(t, `SELECT count(*) FROM oauth_identity WHERE user_id = $1 AND provider = 'github'`, ada.Me.UserID) != 1 {
		t.Fatal("exactly one github identity expected")
	}
}

func TestOAuthSignInSecondSubjectOfProviderByEmail(t *testing.T) {
	t.Parallel()
	e := setup(t)
	ada := e.oauthSignIn(t, "google", claims("g-1", "ada@example.com"))
	sessions := e.count(t, `SELECT count(*) FROM session`)
	_, err := e.svc.OAuthSignIn(e.ctx, "google", claims("g-2", "ada@example.com"), attribution.Touch{})
	if !errors.Is(err, account.ErrIdentityTaken) {
		t.Fatalf("err = %v, want ErrIdentityTaken", err)
	}
	if e.count(t, `SELECT count(*) FROM session`) != sessions ||
		e.count(t, `SELECT count(*) FROM oauth_identity WHERE user_id = $1`, ada.Me.UserID) != 1 ||
		e.count(t, `SELECT count(*) FROM app_user`) != 1 {
		t.Fatal("a refused sign-in must create no session, identity or user")
	}
	// The original identity still signs in.
	if r := e.oauthSignIn(t, "google", claims("g-1", "ada@example.com")); r.Me.UserID != ada.Me.UserID {
		t.Fatal("original identity must still sign in as ada")
	}
}

func TestOAuthLinkConcurrentDifferentSubjectsOneUser(t *testing.T) {
	t.Parallel()
	e := setup(t)
	for round := range 15 {
		ada := e.signUp(t, "ada"+string(rune('a'+round))+"@example.com")
		const n = 6
		errs := make([]error, n)
		start := make(chan struct{})
		var wg sync.WaitGroup
		for i := range n {
			wg.Add(1)
			go func() {
				defer wg.Done()
				<-start
				errs[i] = e.svc.OAuthLink(e.ctx, ada.Me.UserID, "github", claims(string(rune('a'+round))+string(rune('a'+i)), "ada@example.com"))
			}()
		}
		close(start)
		wg.Wait()
		ok := 0
		for _, err := range errs {
			switch {
			case err == nil:
				ok++
			case errors.Is(err, account.ErrIdentityTaken):
			default:
				t.Fatalf("round %d: unexpected error %v", round, err)
			}
		}
		if ok != 1 || e.count(t, `SELECT count(*) FROM oauth_identity WHERE user_id = $1`, ada.Me.UserID) != 1 {
			t.Fatalf("round %d: ok=%d, want exactly one link", round, ok)
		}
	}
}

// pkce is an RFC 7636 verifier and its decoded S256 challenge.
const pkceVerifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"

func pkceChallenge() []byte { return hashOf(pkceVerifier) }

func TestOAuthHandoffAndExchange(t *testing.T) {
	t.Parallel()
	e := setup(t)
	code, err := e.svc.OAuthHandoff(e.ctx, "google", claims("g-1", "ada@example.com"), pkceChallenge(), attribution.Touch{})
	if err != nil {
		t.Fatal(err)
	}
	// The resolution ran (a new user, workspace and identity) but no session exists yet.
	if e.count(t, `SELECT count(*) FROM app_user`) != 1 || e.count(t, `SELECT count(*) FROM oauth_identity`) != 1 ||
		e.count(t, `SELECT count(*) FROM session`) != 0 || e.count(t, `SELECT count(*) FROM auth_handoff`) != 1 {
		t.Fatal("OAuthHandoff must resolve the user and store one handoff, no session")
	}
	r, err := e.svc.ExchangeHandoff(e.ctx, code, pkceVerifier)
	if err != nil {
		t.Fatal(err)
	}
	if r.Token == "" || r.Me.Email != "ada@example.com" || len(r.Me.Providers) != 1 || r.Me.Providers[0] != "google" {
		t.Fatalf("result = %+v", r)
	}
	if e.count(t, `SELECT count(*) FROM session WHERE token_hash = $1 AND user_id = $2`, hashOf(r.Token), r.Me.UserID) != 1 ||
		e.count(t, `SELECT count(*) FROM auth_handoff`) != 0 {
		t.Fatal("ExchangeHandoff must create the session and spend the handoff")
	}
	// Single use.
	if _, err := e.svc.ExchangeHandoff(e.ctx, code, pkceVerifier); !errors.Is(err, session.ErrHandoffInvalid) {
		t.Fatalf("reuse: %v", err)
	}
	// The same identity signs in again through a handoff: the same user, a second session.
	code, err = e.svc.OAuthHandoff(e.ctx, "google", claims("g-1", "ada@example.com"), pkceChallenge(), attribution.Touch{})
	if err != nil {
		t.Fatal(err)
	}
	again, err := e.svc.ExchangeHandoff(e.ctx, code, pkceVerifier)
	if err != nil || again.Me.UserID != r.Me.UserID || again.Token == r.Token {
		t.Fatalf("second handoff: %+v %v", again, err)
	}
}

func TestExchangeHandoffRefusals(t *testing.T) {
	t.Parallel()
	e := setup(t)
	handoff := func() string {
		t.Helper()
		code, err := e.svc.OAuthHandoff(e.ctx, "github", claims("42", "ada@example.com"), pkceChallenge(), attribution.Touch{})
		if err != nil {
			t.Fatal(err)
		}
		return code
	}

	// A wrong verifier is refused and spends the code: the right one no longer works.
	code := handoff()
	if _, err := e.svc.ExchangeHandoff(e.ctx, code, pkceVerifier[:42]+"x"); !errors.Is(err, session.ErrHandoffInvalid) {
		t.Fatalf("wrong verifier: %v", err)
	}
	if _, err := e.svc.ExchangeHandoff(e.ctx, code, pkceVerifier); !errors.Is(err, session.ErrHandoffInvalid) {
		t.Fatalf("after a wrong verifier: %v", err)
	}

	// Expired after session.HandoffTTL (the service's clock is the session store's).
	code = handoff()
	e.clk.advance(session.HandoffTTL)
	if _, err := e.svc.ExchangeHandoff(e.ctx, code, pkceVerifier); !errors.Is(err, session.ErrHandoffExpired) {
		t.Fatalf("expired: %v", err)
	}
	if e.count(t, `SELECT count(*) FROM auth_handoff`) != 0 {
		t.Fatal("an expired handoff must be spent too")
	}
	if e.count(t, `SELECT count(*) FROM session`) != 0 {
		t.Fatal("a refused exchange created a session")
	}

	// Unknown and malformed codes.
	for _, c := range []string{"", "short", strings.Repeat("a", 43)} {
		if _, err := e.svc.ExchangeHandoff(e.ctx, c, pkceVerifier); !errors.Is(err, session.ErrHandoffInvalid) {
			t.Fatalf("code %q: %v", c, err)
		}
	}

	// Rules of the resolution still apply.
	if _, err := e.svc.OAuthHandoff(e.ctx, "myspace", claims("1", "ada@example.com"), pkceChallenge(), attribution.Touch{}); !errors.Is(err, account.ErrUnknownProvider) {
		t.Fatalf("unknown provider: %v", err)
	}
	if _, err := e.svc.OAuthHandoff(e.ctx, "google", claims("", "ada@example.com"), pkceChallenge(), attribution.Touch{}); !errors.Is(err, account.ErrInvalidClaims) {
		t.Fatalf("invalid claims: %v", err)
	}
}

// A handoff of an account deleted before the exchange is gone with it.
func TestHandoffOfDeletedAccount(t *testing.T) {
	t.Parallel()
	e := setup(t)
	ada := e.signUp(t, "ada@example.com")
	code, err := e.svc.OAuthHandoff(e.ctx, "google", claims("g-1", "ada@example.com"), pkceChallenge(), attribution.Touch{})
	if err != nil {
		t.Fatal(err)
	}
	if err := e.svc.RequestDelete(e.ctx, ada.Me.UserID); err != nil {
		t.Fatal(err)
	}
	if err := e.svc.ConfirmDelete(e.ctx, ada.Me.UserID, e.mail.code(t)); err != nil {
		t.Fatal(err)
	}
	if _, err := e.svc.ExchangeHandoff(e.ctx, code, pkceVerifier); !errors.Is(err, session.ErrHandoffInvalid) {
		t.Fatalf("exchange after deletion: %v", err)
	}
	if e.count(t, `SELECT count(*) FROM session`) != 0 {
		t.Fatal("a session for a deleted account")
	}
}
