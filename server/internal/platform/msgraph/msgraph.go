// Package msgraph is the server's way to what a person allows at Microsoft: the consent page's
// address, the exchange of the code it returns for an access token, and reads of Microsoft Graph with
// its rate limits honoured. It knows nothing of what is read or kept: the permissions and the return
// address are the caller's, and so is where a token lives (the To Do import keeps none).
package msgraph

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"golang.org/x/oauth2"
)

const (
	// DefaultAuthBase is Microsoft's sign-in for personal and for work or school accounts ("common").
	DefaultAuthBase = "https://login.microsoftonline.com/common/oauth2/v2.0"
	// DefaultGraphBase is Microsoft Graph.
	DefaultGraphBase = "https://graph.microsoft.com/v1.0"

	maxBody = 32 << 20
	// attempts is how often one read is tried; maxWait the longest pause before the next try.
	attempts = 6
	maxWait  = time.Minute
)

// Errors of the client. None of their messages carries a token, an address or anything read.
var (
	// ErrExpired: the code was used, is too old or was not made for this sign-in; the person signs in again.
	ErrExpired = errors.New("msgraph: the sign-in is no longer valid")
	// ErrUnauthorized: the access token was refused (401).
	ErrUnauthorized = errors.New("msgraph: unauthorized")
	// ErrForbidden: the account may not read this (403).
	ErrForbidden = errors.New("msgraph: forbidden")
	// ErrNotFound: there is no such thing, or the account has no mailbox (404).
	ErrNotFound = errors.New("msgraph: not found")
	// ErrUnavailable: Microsoft is down, slow, unreachable or still limiting us after every try.
	ErrUnavailable = errors.New("msgraph: unavailable")
)

// Client talks to Microsoft for one app registration. Use it by pointer.
type Client struct {
	HTTP                   *http.Client
	ClientID, ClientSecret string
	// AuthBase and GraphBase are Microsoft's own when empty; tests point them at msgraphtest.
	AuthBase, GraphBase string
	// Sleep waits between tries (tests replace it); nil waits for real.
	Sleep func(ctx context.Context, d time.Duration) error
}

func or(s, def string) string {
	if s == "" {
		return def
	}
	return s
}

func (c *Client) oauth(redirect string, scopes []string) *oauth2.Config {
	base := or(c.AuthBase, DefaultAuthBase)
	return &oauth2.Config{ClientID: c.ClientID, ClientSecret: c.ClientSecret, RedirectURL: redirect, Scopes: scopes,
		Endpoint: oauth2.Endpoint{AuthURL: base + "/authorize", TokenURL: base + "/token", AuthStyle: oauth2.AuthStyleInParams}}
}

// AuthURL is the page where the person chooses an account and allows scopes; the browser then returns to
// redirect with state. verifier is the PKCE secret Exchange needs (oauth2.GenerateVerifier).
func (c *Client) AuthURL(state, verifier, redirect string, scopes ...string) string {
	return c.oauth(redirect, scopes).AuthCodeURL(state, oauth2.S256ChallengeOption(verifier),
		oauth2.SetAuthURLParam("response_mode", "query"), oauth2.SetAuthURLParam("prompt", "select_account"))
}

// Token is what an exchange gave.
type Token struct {
	Access string
	// Scopes are the permissions granted, as Microsoft names them.
	Scopes []string
}

// Allows reports whether scope was granted: Microsoft may answer with or without the resource
// ("https://graph.microsoft.com/Tasks.Read") and in another case.
func (t Token) Allows(scope string) bool {
	for _, s := range t.Scopes {
		if strings.EqualFold(s[strings.LastIndexByte(s, '/')+1:], scope[strings.LastIndexByte(scope, '/')+1:]) {
			return true
		}
	}
	return false
}

// Exchange redeems the code of a return to redirect. ErrExpired is for the person to sign in again; any
// other error names the status and Microsoft's short code only.
func (c *Client) Exchange(ctx context.Context, code, verifier, redirect string) (Token, error) {
	tok, err := c.oauth(redirect, nil).Exchange(context.WithValue(ctx, oauth2.HTTPClient, c.HTTP), code, oauth2.VerifierOption(verifier))
	if err != nil {
		var re *oauth2.RetrieveError
		switch {
		case ctx.Err() != nil:
			return Token{}, fmt.Errorf("msgraph: token exchange: %w", ctx.Err())
		case errors.As(err, &re) && re.ErrorCode == "invalid_grant":
			return Token{}, ErrExpired
		case errors.As(err, &re):
			return Token{}, fmt.Errorf("%w: token exchange: status %d %s", ErrUnavailable, re.Response.StatusCode, re.ErrorCode)
		}
		return Token{}, fmt.Errorf("%w: token exchange", ErrUnavailable)
	}
	scope, _ := tok.Extra("scope").(string)
	return Token{Access: tok.AccessToken, Scopes: strings.Fields(scope)}, nil
}

// Get reads target with the token: a path under the Graph base ("/me/todo/lists") or an absolute address
// Graph gave (@odata.nextLink), which must be Graph's own, so that a token never goes anywhere else.
// prefer holds values of the Prefer header. A 429, a 5xx and a broken connection are tried again, after
// the pause Microsoft asks for or a growing one.
func (c *Client) Get(ctx context.Context, token, target string, prefer ...string) ([]byte, error) {
	base := or(c.GraphBase, DefaultGraphBase)
	if strings.HasPrefix(target, "/") {
		target = base + target
	} else if !sameHost(base, target) {
		return nil, fmt.Errorf("%w: an address outside Microsoft Graph", ErrUnavailable)
	}
	var err error
	for try := 0; ; try++ {
		var body []byte
		var wait time.Duration
		if body, wait, err = c.get(ctx, token, target, prefer); err == nil || wait < 0 || try == attempts-1 {
			return body, err
		}
		if wait == 0 {
			wait = time.Second << try
		}
		if serr := c.sleep(ctx, min(wait, maxWait)); serr != nil {
			return nil, serr
		}
	}
}

// sameHost reports whether target is on base's scheme and host.
func sameHost(base, target string) bool {
	b, err1 := url.Parse(base)
	t, err2 := url.Parse(target)
	return err1 == nil && err2 == nil && b.Scheme == t.Scheme && strings.EqualFold(b.Host, t.Host)
}

// get is one try: wait < 0 when another one is pointless, 0 when Microsoft named no pause.
func (c *Client) get(ctx context.Context, token, target string, prefer []string) ([]byte, time.Duration, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, target, nil)
	if err != nil {
		return nil, -1, fmt.Errorf("%w: a bad address", ErrUnavailable)
	}
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Accept", "application/json")
	for _, p := range prefer {
		req.Header.Add("Prefer", p)
	}
	resp, err := c.HTTP.Do(req)
	if err != nil {
		if ctx.Err() != nil {
			return nil, -1, ctx.Err()
		}
		return nil, 0, fmt.Errorf("%w: no connection", ErrUnavailable)
	}
	defer func() { _ = resp.Body.Close() }()
	body, err := io.ReadAll(io.LimitReader(resp.Body, maxBody))
	switch {
	case err != nil && ctx.Err() != nil:
		return nil, -1, ctx.Err()
	case err != nil:
		return nil, 0, fmt.Errorf("%w: reading the answer", ErrUnavailable)
	case resp.StatusCode == http.StatusOK:
		return body, 0, nil
	case resp.StatusCode == http.StatusUnauthorized:
		return nil, -1, ErrUnauthorized
	case resp.StatusCode == http.StatusForbidden:
		return nil, -1, fmt.Errorf("%w: %s", ErrForbidden, errorCode(body))
	case resp.StatusCode == http.StatusNotFound:
		return nil, -1, fmt.Errorf("%w: %s", ErrNotFound, errorCode(body))
	}
	err = fmt.Errorf("%w: status %d %s", ErrUnavailable, resp.StatusCode, errorCode(body))
	if resp.StatusCode != http.StatusTooManyRequests && resp.StatusCode < http.StatusInternalServerError {
		return nil, -1, err
	}
	secs, _ := strconv.Atoi(resp.Header.Get("Retry-After"))
	return nil, time.Duration(max(secs, 0)) * time.Second, err
}

// errorCode is Graph's short code ("MailboxNotEnabledForRESTAPI"), cut to what a code looks like: its message
// may name a person.
func errorCode(body []byte) string {
	var e struct {
		Error struct {
			Code string `json:"code"`
		} `json:"error"`
	}
	_ = json.Unmarshal(body, &e)
	code := strings.Map(func(r rune) rune {
		if r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' || r >= '0' && r <= '9' || r == '_' || r == '.' {
			return r
		}
		return -1
	}, e.Error.Code)
	return code[:min(len(code), 64)]
}

func (c *Client) sleep(ctx context.Context, d time.Duration) error {
	if c.Sleep != nil {
		return c.Sleep(ctx, d)
	}
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-t.C:
		return nil
	}
}
