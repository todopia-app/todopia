//go:build integration

package account_test

import (
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"todopia/server/internal/identity/account"
	"todopia/server/internal/identity/attribution"
)

// source reads app_user.signup_source; ok is false for NULL.
func (e *env) source(t *testing.T, id uuid.UUID) (s string, ok bool) {
	t.Helper()
	var v *string
	if err := e.pool.QueryRow(e.ctx, `SELECT signup_source FROM app_user WHERE id = $1`, id).Scan(&v); err != nil {
		t.Fatal(err)
	}
	if v == nil {
		return "", false
	}
	return *v, true
}

func (e *env) signUpWithSource(t *testing.T, email, source string) account.Result {
	t.Helper()
	if err := e.svc.SignUp(e.ctx, email, pw); err != nil {
		t.Fatalf("SignUp: %v", err)
	}
	r, err := e.svc.VerifySignUp(e.ctx, email, e.mail.code(t), attribution.Touch{}, account.WithSource(source))
	if err != nil {
		t.Fatalf("VerifySignUp: %v", err)
	}
	e.clk.advance(time.Hour)
	return r
}

func TestSignUpStoresSource(t *testing.T) {
	t.Parallel()
	e := setup(t)
	r := e.signUpWithSource(t, "ada@example.com", "a friend")
	if s, ok := e.source(t, r.Me.UserID); !ok || s != "a friend" {
		t.Fatalf("signup_source = %q, %v, want \"a friend\"", s, ok)
	}
	if r := e.signUp(t, "bob@example.com"); true {
		if _, ok := e.source(t, r.Me.UserID); ok {
			t.Fatal("a sign-up without a source must store NULL")
		}
	}
}

func TestOAuthSignUpStoresSource(t *testing.T) {
	t.Parallel()
	e := setup(t)
	r, err := e.svc.OAuthSignIn(e.ctx, "google", claims("g-1", "ada@example.com"), attribution.Touch{}, account.WithSource("Hacker News"))
	if err != nil {
		t.Fatal(err)
	}
	if s, ok := e.source(t, r.Me.UserID); !ok || s != "Hacker News" {
		t.Fatalf("signup_source = %q, %v", s, ok)
	}
	h, err := e.svc.OAuthHandoff(e.ctx, "github", claims("7", "bob@example.com"), pkceChallenge(), attribution.Touch{}, account.WithSource("Reddit"))
	if err != nil || h == "" {
		t.Fatalf("OAuthHandoff: %q, %v", h, err)
	}
	var s string
	if err := e.pool.QueryRow(e.ctx, `SELECT signup_source FROM app_user WHERE email = 'bob@example.com'`).Scan(&s); err != nil || s != "Reddit" {
		t.Fatalf("native signup_source = %q, %v", s, err)
	}
}

func TestSourceTrimmedAndCapped(t *testing.T) {
	t.Parallel()
	e := setup(t)
	cases := []struct {
		name, in, want string
		null           bool
	}{
		{"trimmed", "  a podcast \n", "a podcast", false},
		{"empty", "", "", true},
		{"blank", " \t ", "", true},
		{"invalid utf-8", "a\xffb", "ab", false},
		{"NUL", "a\x00b", "ab", false},
		{"capped at 200 runes", strings.Repeat("é", 250), strings.Repeat("é", 200), false},
	}
	for i, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			r, err := e.svc.OAuthSignIn(e.ctx, "google", claims(fmt.Sprintf("s-%d", i), fmt.Sprintf("u%d@example.com", i)), attribution.Touch{}, account.WithSource(c.in))
			if err != nil {
				t.Fatal(err)
			}
			s, ok := e.source(t, r.Me.UserID)
			if ok == c.null || s != c.want {
				t.Fatalf("case %d: signup_source = %q (set %v), want %q (null %v)", i, s, ok, c.want, c.null)
			}
		})
	}
}

func TestExistingAccountSourceUnchanged(t *testing.T) {
	t.Parallel()
	e := setup(t)
	first, err := e.svc.OAuthSignIn(e.ctx, "google", claims("g-1", "ada@example.com"), attribution.Touch{}, account.WithSource("first"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := e.svc.OAuthSignIn(e.ctx, "google", claims("g-1", "ada@example.com"), attribution.Touch{}, account.WithSource("second")); err != nil {
		t.Fatal(err)
	}
	// An account with no source also stays without one.
	plain := e.oauthSignIn(t, "github", claims("9", "cy@example.com"))
	if _, err := e.svc.OAuthSignIn(e.ctx, "github", claims("9", "cy@example.com"), attribution.Touch{}, account.WithSource("late")); err != nil {
		t.Fatal(err)
	}
	if s, _ := e.source(t, first.Me.UserID); s != "first" {
		t.Fatalf("signup_source = %q, want first", s)
	}
	if _, ok := e.source(t, plain.Me.UserID); ok {
		t.Fatal("a returning account must not gain a source")
	}
}
