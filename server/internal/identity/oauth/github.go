package oauth

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"

	"golang.org/x/oauth2"
)

// github is plain OAuth 2.0 (no ID token): the user and the verified email
// come from the REST API with the access token.
type github struct {
	cfg    oauth2.Config
	apiURL string
	client *http.Client
}

// NewGitHub returns the GitHub provider (scopes read:user user:email, PKCE on,
// prompt=select_account supported).
// A nil ep selects the production endpoints.
func NewGitHub(id, secret, redirect string, ep *Endpoints) Provider {
	e := Endpoints{
		AuthURL:  "https://github.com/login/oauth/authorize",
		TokenURL: "https://github.com/login/oauth/access_token",
		APIURL:   "https://api.github.com",
	}
	if ep != nil {
		e = *ep
	}
	return &github{
		cfg: oauth2.Config{
			ClientID:     id,
			ClientSecret: secret,
			RedirectURL:  redirect,
			Scopes:       []string{"read:user", "user:email"},
			Endpoint:     oauth2.Endpoint{AuthURL: e.AuthURL, TokenURL: e.TokenURL, AuthStyle: oauth2.AuthStyleInParams},
		},
		apiURL: strings.TrimRight(e.APIURL, "/"),
		client: newHTTPClient(),
	}
}

func (g *github) Name() string { return "github" }
func (g *github) PKCE() bool   { return true }

// AuthURL ignores the nonce: GitHub has no ID token to bind it to. GitHub
// documents prompt=select_account (its account picker).
func (g *github) AuthURL(state, verifier, _ string, selectAccount bool) string {
	return g.cfg.AuthCodeURL(state, authOptions(true, verifier, "", selectAccount)...)
}

func (g *github) Exchange(ctx context.Context, code, verifier, _ string) (Claims, error) {
	tok, err := exchange(ctx, &g.cfg, g.client, "github", code, verifier, true)
	if err != nil {
		return Claims{}, err
	}
	var user struct {
		ID int64 `json:"id"`
	}
	if err := g.get(ctx, tok.AccessToken, "/user", &user); err != nil {
		return Claims{}, err
	}
	if user.ID == 0 {
		return Claims{}, fmt.Errorf("oauth: github: user has no id")
	}
	var emails []struct {
		Email    string `json:"email"`
		Primary  bool   `json:"primary"`
		Verified bool   `json:"verified"`
	}
	if err := g.get(ctx, tok.AccessToken, "/user/emails?per_page=100", &emails); err != nil {
		return Claims{}, err
	}
	for _, e := range emails {
		if e.Primary && e.Verified {
			if email := normalizeEmail(e.Email); email != "" {
				return Claims{Subject: strconv.FormatInt(user.ID, 10), Email: email}, nil
			}
		}
	}
	return Claims{}, ErrEmailUnverified
}

// get decodes a GitHub API response into out. Errors carry the status only.
func (g *github) get(ctx context.Context, accessToken, path string, out any) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, g.apiURL+path, nil)
	if err != nil {
		return fmt.Errorf("oauth: github: api request: %w", err)
	}
	req.Header.Set("Authorization", "Bearer "+accessToken)
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("X-GitHub-Api-Version", "2022-11-28")
	resp, err := g.client.Do(req)
	if err != nil {
		if ctx.Err() != nil {
			return fmt.Errorf("oauth: github: api %s: %w", apiName(path), ctx.Err())
		}
		return fmt.Errorf("oauth: github: api %s: request failed", apiName(path))
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("oauth: github: api %s: status %d", apiName(path), resp.StatusCode)
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, maxBody)).Decode(out); err != nil {
		return fmt.Errorf("oauth: github: api %s: malformed response", apiName(path))
	}
	return nil
}

// apiName is the path without its query, for error messages.
func apiName(path string) string {
	name, _, _ := strings.Cut(path, "?")
	return name
}
