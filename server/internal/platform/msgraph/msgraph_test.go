package msgraph_test

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"strings"
	"testing"
	"time"

	"todopia/server/internal/platform/msgraph"
	"todopia/server/internal/platform/msgraph/msgraphtest"
)

const redirect = "https://app.example/back"

func setup(t *testing.T) (*msgraphtest.Server, *msgraph.Client, *[]time.Duration) {
	t.Helper()
	f := msgraphtest.New(t)
	var waits []time.Duration
	c := &msgraph.Client{HTTP: &http.Client{Timeout: 5 * time.Second}, ClientID: msgraphtest.ClientID, ClientSecret: msgraphtest.ClientSecret,
		AuthBase: f.AuthBase(), GraphBase: f.GraphBase(),
		Sleep: func(ctx context.Context, d time.Duration) error { waits = append(waits, d); return ctx.Err() }}
	return f, c, &waits
}

func TestAuthURLIsMicrosofts(t *testing.T) {
	c := &msgraph.Client{ClientID: "app"}
	u, err := url.Parse(c.AuthURL("st", "verifier", redirect, "Tasks.Read"))
	if err != nil {
		t.Fatal(err)
	}
	if got := u.Scheme + "://" + u.Host + u.Path; got != msgraph.DefaultAuthBase+"/authorize" {
		t.Errorf("address = %s", got)
	}
	q := u.Query()
	for k, want := range map[string]string{"client_id": "app", "response_type": "code", "redirect_uri": redirect, "scope": "Tasks.Read", "state": "st",
		"code_challenge_method": "S256", "response_mode": "query", "prompt": "select_account"} {
		if q.Get(k) != want {
			t.Errorf("%s = %q, want %q", k, q.Get(k), want)
		}
	}
	if c := q.Get("code_challenge"); c == "" || c == "verifier" {
		t.Errorf("code_challenge = %q", c)
	}
}

func TestSignIn(t *testing.T) {
	f, c, _ := setup(t)
	back := f.SignIn(t, c.AuthURL("st", "verifier-1", redirect, "Tasks.Read"))
	if back.Get("state") != "st" {
		t.Fatalf("came back with %v", back)
	}
	tok, err := c.Exchange(t.Context(), back.Get("code"), "verifier-1", redirect)
	if err != nil {
		t.Fatal(err)
	}
	if !tok.Allows("Tasks.Read") || !tok.Allows("https://graph.microsoft.com/tasks.read") || tok.Allows("Calendars.Read") {
		t.Errorf("scopes = %v", tok.Scopes)
	}
	if _, err := c.Exchange(t.Context(), back.Get("code"), "verifier-1", redirect); !errors.Is(err, msgraph.ErrExpired) {
		t.Errorf("a used code: %v, want ErrExpired", err)
	}
	back = f.SignIn(t, c.AuthURL("st", "verifier-1", redirect, "Tasks.Read"))
	if _, err := c.Exchange(t.Context(), back.Get("code"), "another", redirect); !errors.Is(err, msgraph.ErrExpired) {
		t.Errorf("another verifier: %v, want ErrExpired", err)
	}
}

func TestExchangeFailures(t *testing.T) {
	f, c, _ := setup(t)
	back := f.SignIn(t, c.AuthURL("st", "v", redirect, "Tasks.Read"))
	c.ClientSecret = "wrong-secret"
	_, err := c.Exchange(t.Context(), back.Get("code"), "v", redirect)
	if !errors.Is(err, msgraph.ErrUnavailable) || !strings.Contains(err.Error(), "invalid_client") || strings.Contains(err.Error(), "wrong-secret") || strings.Contains(err.Error(), "AADSTS") {
		t.Errorf("a wrong secret: %v", err)
	}
	c.AuthBase = "http://127.0.0.1:1"
	if _, err := c.Exchange(t.Context(), "c", "v", redirect); !errors.Is(err, msgraph.ErrUnavailable) {
		t.Errorf("no connection: %v", err)
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err := c.Exchange(ctx, "c", "v", redirect); !errors.Is(err, context.Canceled) {
		t.Errorf("cancelled: %v", err)
	}
}

func TestGetFollowsPagesAndPrefers(t *testing.T) {
	f, c, _ := setup(t)
	f.Lists = []msgraphtest.Object{{"id": "a"}, {"id": "b"}, {"id": "c"}}
	target, ids := "/me/todo/lists", ""
	for target != "" {
		body, err := c.Get(t.Context(), f.Token(), target, `odata.maxpagesize=2`)
		if err != nil {
			t.Fatal(err)
		}
		var page struct {
			Value []struct{ ID string }
			Next  string `json:"@odata.nextLink"`
		}
		if err := json.Unmarshal(body, &page); err != nil {
			t.Fatal(err)
		}
		for _, v := range page.Value {
			ids += v.ID
		}
		target = page.Next
	}
	if ids != "abc" {
		t.Errorf("read %q, want abc", ids)
	}
	if p := f.Prefer(); len(p) != 2 || p[0] != "odata.maxpagesize=2" {
		t.Errorf("Prefer = %v", p)
	}
}

// A token is sent nowhere but to Graph, whatever address an answer names.
func TestGetRefusesAnotherHost(t *testing.T) {
	f, c, _ := setup(t)
	for _, target := range []string{"https://evil.example/v1.0/me", "http://127.0.0.1:1/v1.0/me/todo/lists", strings.Replace(f.GraphBase(), "http://", "https://", 1) + "/me", "::"} {
		if _, err := c.Get(t.Context(), f.Token(), target); !errors.Is(err, msgraph.ErrUnavailable) {
			t.Errorf("%s: %v", target, err)
		}
	}
	if r := f.Requests(); len(r) != 0 {
		t.Errorf("requests = %v", r)
	}
}

func TestGetWaitsAsAsked(t *testing.T) {
	f, c, waits := setup(t)
	f.Fail("/lists", http.StatusTooManyRequests, "TooManyRequests", 7, 2)
	f.Fail("/lists", http.StatusServiceUnavailable, "ServiceUnavailable", 0, 1)
	f.Fail("/lists", http.StatusTooManyRequests, "TooManyRequests", 3600, 1)
	if _, err := c.Get(t.Context(), f.Token(), "/me/todo/lists"); err != nil {
		t.Fatal(err)
	}
	want := []time.Duration{7 * time.Second, 7 * time.Second, 4 * time.Second, time.Minute}
	if len(*waits) != len(want) {
		t.Fatalf("waits = %v, want %v", *waits, want)
	}
	for i := range want {
		if (*waits)[i] != want[i] {
			t.Fatalf("waits = %v, want %v", *waits, want)
		}
	}
	f.Fail("/lists", http.StatusTooManyRequests, "TooManyRequests", 1, 100)
	before := len(f.Requests())
	if _, err := c.Get(t.Context(), f.Token(), "/me/todo/lists"); !errors.Is(err, msgraph.ErrUnavailable) || !strings.Contains(err.Error(), "429") {
		t.Errorf("limited for good: %v", err)
	}
	if n := len(f.Requests()) - before; n != 6 {
		t.Errorf("%d tries, want 6", n)
	}
}

func TestGetErrors(t *testing.T) {
	f, c, waits := setup(t)
	for status, want := range map[int]error{http.StatusForbidden: msgraph.ErrForbidden, http.StatusNotFound: msgraph.ErrNotFound, http.StatusBadRequest: msgraph.ErrUnavailable} {
		f.Fail("/lists", status, "Some Code <b>", 0, 1)
		_, err := c.Get(t.Context(), f.Token(), "/me/todo/lists")
		if !errors.Is(err, want) || !strings.Contains(err.Error(), "SomeCodeb") || strings.Contains(err.Error(), "example.com") {
			t.Errorf("%d: %v", status, err)
		}
	}
	if _, err := c.Get(t.Context(), "nobody", "/me/todo/lists"); !errors.Is(err, msgraph.ErrUnauthorized) {
		t.Errorf("a bad token: %v", err)
	}
	if len(*waits) != 0 {
		t.Errorf("waited %v for what no wait helps", *waits)
	}
	c.GraphBase = "http://127.0.0.1:1"
	if _, err := c.Get(t.Context(), "x", "/me/todo/lists"); !errors.Is(err, msgraph.ErrUnavailable) || len(*waits) != 5 {
		t.Errorf("no connection: %v after %d waits", err, len(*waits))
	}
	ctx, cancel := context.WithCancel(t.Context())
	c.Sleep = func(ctx context.Context, _ time.Duration) error { cancel(); return ctx.Err() }
	if _, err := c.Get(ctx, "x", "/me/todo/lists"); !errors.Is(err, context.Canceled) {
		t.Errorf("cancelled while waiting: %v", err)
	}
	if _, err := c.Get(ctx, "x", "/me/todo/lists"); !errors.Is(err, context.Canceled) {
		t.Errorf("cancelled: %v", err)
	}
}

// The real wait ends with the context.
func TestSleepEndsWithTheContext(t *testing.T) {
	f, c, _ := setup(t)
	c.Sleep = nil
	f.Fail("/lists", http.StatusTooManyRequests, "TooManyRequests", 30, 100)
	ctx, cancel := context.WithTimeout(t.Context(), 50*time.Millisecond)
	defer cancel()
	if _, err := c.Get(ctx, f.Token(), "/me/todo/lists"); !errors.Is(err, context.DeadlineExceeded) {
		t.Errorf("err = %v", err)
	}
}
