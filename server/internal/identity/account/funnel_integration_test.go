//go:build integration

package account_test

import (
	"testing"

	"todopia/server/internal/identity/attribution"
)

// signupRow is the account's stored funnel columns.
func (e *env) signupRow(t *testing.T, email string) (channel string, campaign *string) {
	t.Helper()
	if err := e.pool.QueryRow(e.ctx, `SELECT signup_channel, signup_utm->>'utm_campaign' FROM app_user WHERE email = $1`, email).Scan(&channel, &campaign); err != nil {
		t.Fatal(err)
	}
	return channel, campaign
}

func TestVerifySignUpStoresTouch(t *testing.T) {
	t.Parallel()
	e := setup(t)
	if err := e.svc.SignUp(e.ctx, "ada@example.com", pw); err != nil {
		t.Fatal(err)
	}
	touch := attribution.Touch{Source: "HN", Campaign: "wave1"}.Clean("todopia.app")
	r, err := e.svc.VerifySignUp(e.ctx, "ada@example.com", e.mail.code(t), touch)
	if err != nil {
		t.Fatal(err)
	}
	if !r.Created {
		t.Fatal("Created = false for a new account")
	}
	ch, camp := e.signupRow(t, "ada@example.com")
	if ch != "hn" || camp == nil || *camp != "wave1" {
		t.Fatalf("signup_channel = %q, campaign = %v; want hn, wave1", ch, camp)
	}
	if len(e.created) != 1 || e.created[0] != r.Me.UserID {
		t.Fatalf("Created hook calls = %v, want [%s]", e.created, r.Me.UserID)
	}
}

func TestSignUpWithoutTouchIsDirect(t *testing.T) {
	t.Parallel()
	e := setup(t)
	e.signUp(t, "ada@example.com")
	if ch, camp := e.signupRow(t, "ada@example.com"); ch != "direct" || camp != nil {
		t.Fatalf("signup_channel = %q, campaign = %v; want direct, none", ch, camp)
	}
}

func TestOAuthSignInCreatedFlag(t *testing.T) {
	t.Parallel()
	e := setup(t)
	first, err := e.svc.OAuthSignIn(e.ctx, "google", claims("g-1", "ada@example.com"), attribution.Touch{Ref: "news.ycombinator.com"})
	if err != nil {
		t.Fatal(err)
	}
	second, err := e.svc.OAuthSignIn(e.ctx, "google", claims("g-1", "ada@example.com"), attribution.Touch{})
	if err != nil {
		t.Fatal(err)
	}
	if !first.Created || second.Created {
		t.Fatalf("Created = %v, %v; want true, false", first.Created, second.Created)
	}
	if ch, _ := e.signupRow(t, "ada@example.com"); ch != "news.ycombinator.com" {
		t.Fatalf("signup_channel = %q", ch)
	}
	if len(e.created) != 1 {
		t.Fatalf("Created hook called %d times, want once", len(e.created))
	}
}

func TestOAuthHandoffStoresTouch(t *testing.T) {
	t.Parallel()
	e := setup(t)
	if _, err := e.svc.OAuthHandoff(e.ctx, "google", claims("g-1", "ada@example.com"), pkceChallenge(), attribution.Touch{Source: "x"}); err != nil {
		t.Fatal(err)
	}
	if ch, _ := e.signupRow(t, "ada@example.com"); ch != "x" || len(e.created) != 1 {
		t.Fatalf("signup_channel = %q, created calls %d; want x, 1", ch, len(e.created))
	}
}

func TestExistingAccountKeepsChannel(t *testing.T) {
	t.Parallel()
	e := setup(t)
	e.signUp(t, "ada@example.com")
	// A later OAuth sign-in through a campaign link links Google to the existing account.
	r, err := e.svc.OAuthSignIn(e.ctx, "google", claims("g-1", "ada@example.com"), attribution.Touch{Source: "linkedin"})
	if err != nil {
		t.Fatal(err)
	}
	if r.Created {
		t.Fatal("Created = true for an existing account")
	}
	if ch, _ := e.signupRow(t, "ada@example.com"); ch != "direct" {
		t.Fatalf("signup_channel = %q, want direct (unchanged)", ch)
	}
}
