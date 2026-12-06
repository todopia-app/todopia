package oauth_test

import (
	"context"
	"errors"
	"net/http"
	"net/url"
	"strings"
	"testing"
	"time"

	"todopia/server/internal/identity/oauth"
	"todopia/server/internal/identity/oauth/oauthtest"

	"golang.org/x/oauth2"
)

const (
	clientID     = "test-client-id"
	clientSecret = "test-client-secret"
	redirect     = "http://127.0.0.1:5173/api/auth/oauth/x/callback"
)

type login struct{ code, verifier, nonce string }

// authorize runs the browser leg against the fake: it builds the provider's
// authorization URL, follows it once and returns the code the fake redirected
// back with.
func authorize(t *testing.T, p oauth.Provider) login {
	t.Helper()
	l := login{verifier: oauth2.GenerateVerifier(), nonce: "nonce-" + p.Name()}
	client := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	req, err := http.NewRequestWithContext(context.Background(), http.MethodGet, p.AuthURL("state-1", l.verifier, l.nonce, false), nil)
	if err != nil {
		t.Fatal(err)
	}
	resp, err := client.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusFound {
		t.Fatalf("authorization status %d", resp.StatusCode)
	}
	loc, err := url.Parse(resp.Header.Get("Location"))
	if err != nil {
		t.Fatal(err)
	}
	if got := loc.Query().Get("state"); got != "state-1" {
		t.Fatalf("state = %q", got)
	}
	l.code = loc.Query().Get("code")
	if l.code == "" {
		t.Fatal("no code in redirect")
	}
	return l
}

func exchange(t *testing.T, p oauth.Provider, l login) (oauth.Claims, error) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	return p.Exchange(ctx, l.code, l.verifier, l.nonce)
}

type oidcCase struct {
	name string
	make func(*oauth.Endpoints) oauth.Provider
}

var oidcCases = []oidcCase{
	{"google", func(ep *oauth.Endpoints) oauth.Provider { return oauth.NewGoogle(clientID, clientSecret, redirect, ep) }},
	{"linkedin", func(ep *oauth.Endpoints) oauth.Provider {
		return oauth.NewLinkedIn(clientID, clientSecret, redirect, ep)
	}},
}

func TestOIDCHappyPath(t *testing.T) {
	for _, c := range oidcCases {
		t.Run(c.name, func(t *testing.T) {
			f := oauthtest.New(t)
			f.Subject = "sub-42"
			f.Email = "  Ada.Lovelace@Example.COM "
			p := c.make(f.Endpoints())
			got, err := exchange(t, p, authorize(t, p))
			if err != nil {
				t.Fatal(err)
			}
			if want := (oauth.Claims{Subject: "sub-42", Email: "ada.lovelace@example.com"}); got != want {
				t.Fatalf("claims = %+v, want %+v", got, want)
			}
		})
	}
}

func TestOIDCRejections(t *testing.T) {
	for _, c := range oidcCases {
		t.Run(c.name+"/unverified email", func(t *testing.T) {
			f := oauthtest.New(t)
			f.EmailVerified = false
			p := c.make(f.Endpoints())
			if _, err := exchange(t, p, authorize(t, p)); !errors.Is(err, oauth.ErrEmailUnverified) {
				t.Fatalf("err = %v, want ErrEmailUnverified", err)
			}
		})
		t.Run(c.name+"/wrong nonce", func(t *testing.T) {
			f := oauthtest.New(t)
			f.Nonce = "someone-elses-nonce"
			p := c.make(f.Endpoints())
			if _, err := exchange(t, p, authorize(t, p)); err == nil {
				t.Fatal("wrong nonce accepted")
			}
		})
		t.Run(c.name+"/empty nonce", func(t *testing.T) {
			f := oauthtest.New(t)
			p := c.make(f.Endpoints())
			l := authorize(t, p)
			l.nonce = ""
			if _, err := exchange(t, p, l); err == nil {
				t.Fatal("empty nonce accepted")
			}
		})
		t.Run(c.name+"/wrong audience", func(t *testing.T) {
			f := oauthtest.New(t)
			f.Audience = "another-client"
			p := c.make(f.Endpoints())
			if _, err := exchange(t, p, authorize(t, p)); err == nil {
				t.Fatal("wrong audience accepted")
			}
		})
		t.Run(c.name+"/wrong issuer", func(t *testing.T) {
			f := oauthtest.New(t)
			ep := f.Endpoints()
			ep.Issuer = "https://elsewhere.example.com"
			p := c.make(ep)
			if _, err := exchange(t, p, authorize(t, p)); err == nil {
				t.Fatal("wrong issuer accepted")
			}
		})
		t.Run(c.name+"/replayed code", func(t *testing.T) {
			f := oauthtest.New(t)
			p := c.make(f.Endpoints())
			l := authorize(t, p)
			if _, err := exchange(t, p, l); err != nil {
				t.Fatal(err)
			}
			_, err := exchange(t, p, l)
			if err == nil {
				t.Fatal("replayed code accepted")
			}
			for _, secret := range []string{l.code, clientSecret, l.verifier} {
				if strings.Contains(err.Error(), secret) {
					t.Fatalf("error leaks a secret: %v", err)
				}
			}
		})
	}
}

func TestPKCEVerifierIsChecked(t *testing.T) {
	f := oauthtest.New(t)
	p := oauth.NewGoogle(clientID, clientSecret, redirect, f.Endpoints())
	l := authorize(t, p)
	l.verifier = oauth2.GenerateVerifier()
	if _, err := exchange(t, p, l); err == nil {
		t.Fatal("wrong PKCE verifier accepted")
	}
}

func TestExchangeHonoursContext(t *testing.T) {
	f := oauthtest.New(t)
	p := oauth.NewGoogle(clientID, clientSecret, redirect, f.Endpoints())
	l := authorize(t, p)
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := p.Exchange(ctx, l.code, l.verifier, l.nonce); !errors.Is(err, context.Canceled) {
		t.Fatalf("err = %v, want context.Canceled", err)
	}
}

func TestGitHub(t *testing.T) {
	newProvider := func(f *oauthtest.Fake) oauth.Provider {
		return oauth.NewGitHub(clientID, clientSecret, redirect, f.Endpoints())
	}

	t.Run("primary verified chosen among three", func(t *testing.T) {
		f := oauthtest.New(t)
		f.Subject = "583231"
		f.GitHubEmails = []oauthtest.GitHubEmail{
			{Email: "old@example.com", Verified: true},
			{Email: "Main@Example.com", Primary: true, Verified: true},
			{Email: "new@example.com"},
		}
		p := newProvider(f)
		got, err := exchange(t, p, authorize(t, p))
		if err != nil {
			t.Fatal(err)
		}
		if want := (oauth.Claims{Subject: "583231", Email: "main@example.com"}); got != want {
			t.Fatalf("claims = %+v, want %+v", got, want)
		}
	})
	t.Run("only unverified", func(t *testing.T) {
		f := oauthtest.New(t)
		f.GitHubEmails = []oauthtest.GitHubEmail{
			{Email: "a@example.com", Primary: true},
			{Email: "b@example.com"},
		}
		p := newProvider(f)
		if _, err := exchange(t, p, authorize(t, p)); !errors.Is(err, oauth.ErrEmailUnverified) {
			t.Fatalf("err = %v, want ErrEmailUnverified", err)
		}
	})
	t.Run("verified but not primary", func(t *testing.T) {
		f := oauthtest.New(t)
		f.GitHubEmails = []oauthtest.GitHubEmail{
			{Email: "a@example.com", Primary: true},
			{Email: "b@example.com", Verified: true},
		}
		p := newProvider(f)
		if _, err := exchange(t, p, authorize(t, p)); !errors.Is(err, oauth.ErrEmailUnverified) {
			t.Fatalf("err = %v, want ErrEmailUnverified", err)
		}
	})
	t.Run("no emails", func(t *testing.T) {
		f := oauthtest.New(t)
		f.GitHubEmails = []oauthtest.GitHubEmail{}
		p := newProvider(f)
		if _, err := exchange(t, p, authorize(t, p)); !errors.Is(err, oauth.ErrEmailUnverified) {
			t.Fatalf("err = %v, want ErrEmailUnverified", err)
		}
	})
	t.Run("replayed code", func(t *testing.T) {
		f := oauthtest.New(t)
		p := newProvider(f)
		l := authorize(t, p)
		if _, err := exchange(t, p, l); err != nil {
			t.Fatal(err)
		}
		if _, err := exchange(t, p, l); err == nil {
			t.Fatal("replayed code accepted")
		}
	})
	t.Run("wrong PKCE verifier", func(t *testing.T) {
		f := oauthtest.New(t)
		p := newProvider(f)
		l := authorize(t, p)
		l.verifier = oauth2.GenerateVerifier()
		if _, err := exchange(t, p, l); err == nil {
			t.Fatal("wrong PKCE verifier accepted")
		}
	})
	t.Run("bare Code works without a nonce", func(t *testing.T) {
		f := oauthtest.New(t)
		p := newProvider(f)
		if _, err := p.Exchange(context.Background(), f.Code(), "", ""); err != nil {
			t.Fatal(err)
		}
	})
}

func TestAuthURL(t *testing.T) {
	providers := []struct {
		p      oauth.Provider
		pkce   bool
		nonce  bool
		prompt bool // supports prompt=select_account
		host   string
		scope  string
	}{
		{oauth.NewGoogle(clientID, clientSecret, redirect, nil), true, true, true, "accounts.google.com", "openid email"},
		{oauth.NewGitHub(clientID, clientSecret, redirect, nil), true, false, true, "github.com", "read:user user:email"},
		{oauth.NewLinkedIn(clientID, clientSecret, redirect, nil), false, true, false, "www.linkedin.com", "openid email profile"},
	}
	for _, c := range providers {
		t.Run(c.p.Name(), func(t *testing.T) {
			verifier := oauth2.GenerateVerifier()
			u, err := url.Parse(c.p.AuthURL("the-state", verifier, "the-nonce", false))
			if err != nil {
				t.Fatal(err)
			}
			q := u.Query()
			if q.Has("prompt") {
				t.Errorf("prompt without selectAccount: %q", q.Get("prompt"))
			}
			sel, err := url.Parse(c.p.AuthURL("the-state", verifier, "the-nonce", true))
			if err != nil {
				t.Fatal(err)
			}
			if got := sel.Query().Get("prompt") == "select_account"; got != c.prompt {
				t.Errorf("prompt=select_account present = %v, want %v", got, c.prompt)
			}
			if u.Host != c.host {
				t.Errorf("host = %q, want %q", u.Host, c.host)
			}
			if c.p.PKCE() != c.pkce {
				t.Errorf("PKCE() = %v, want %v", c.p.PKCE(), c.pkce)
			}
			if got := q.Get("code_challenge_method") == "S256"; got != c.pkce {
				t.Errorf("S256 present = %v, want %v", got, c.pkce)
			}
			if c.pkce && q.Get("code_challenge") != oauth2.S256ChallengeFromVerifier(verifier) {
				t.Errorf("code_challenge = %q", q.Get("code_challenge"))
			}
			if !c.pkce && q.Has("code_challenge") {
				t.Error("code_challenge present without PKCE")
			}
			if q.Get("state") != "the-state" {
				t.Errorf("state = %q", q.Get("state"))
			}
			if got := q.Get("nonce") == "the-nonce"; got != c.nonce {
				t.Errorf("nonce present = %v, want %v", got, c.nonce)
			}
			if q.Get("client_id") != clientID || q.Get("redirect_uri") != redirect || q.Get("response_type") != "code" {
				t.Errorf("query = %v", q)
			}
			if q.Get("scope") != c.scope {
				t.Errorf("scope = %q, want %q", q.Get("scope"), c.scope)
			}
		})
	}
}
