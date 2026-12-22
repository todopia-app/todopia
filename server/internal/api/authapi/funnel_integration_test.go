//go:build integration

package authapi_test

import (
	"net/url"
	"testing"
)

func (f *fx) channel(email string) (channel string, campaign *string) {
	f.t.Helper()
	if err := f.pool.QueryRow(f.ctx, `SELECT signup_channel, signup_utm->>'utm_campaign' FROM app_user WHERE email = $1`, email).Scan(&channel, &campaign); err != nil {
		f.t.Fatal(err)
	}
	return channel, campaign
}

func TestSignUpTouchFromBody(t *testing.T) {
	t.Parallel()
	f := setup(t)
	resp, body := f.call("POST", "/api/auth/signup", js(map[string]string{"email": "new@example.com", "password": pw}))
	wantStatus(t, resp, body, 202)
	resp, body = f.call("POST", "/api/auth/signup/verify", js(map[string]any{
		"email": "new@example.com", "code": f.mail.code(t, "new@example.com"),
		"attribution": map[string]string{"utm_source": "Reddit", "utm_campaign": "wave1", "ref": "www.reddit.com"},
	}))
	wantStatus(t, resp, body, 200)
	if ch, camp := f.channel("new@example.com"); ch != "reddit" || camp == nil || *camp != "wave1" {
		t.Fatalf("channel %q, campaign %v", ch, camp)
	}
}

func TestSignUpWithoutTouchStillWorks(t *testing.T) {
	t.Parallel()
	f := setup(t)
	f.signUp("plain@example.com") // the old body, with no attribution
	if ch, _ := f.channel("plain@example.com"); ch != "direct" {
		t.Fatalf("channel %q, want direct", ch)
	}
}

func TestOAuthStartKeepsTouchInFlow(t *testing.T) {
	t.Parallel()
	f := setup(t)
	f.fake.Subject, f.fake.Email = "77", "touch@example.com"
	resp, body := f.call("GET", "/api/auth/oauth/google/start?intent=signin&utm_source=hn&utm_campaign=wave1&code=leak", "")
	wantStatus(t, resp, body, 302)
	loc, err := url.Parse(resp.Header.Get("Location"))
	if err != nil {
		t.Fatal(err)
	}
	flow := cookie(resp, "tp_oauth")
	if flow == nil {
		t.Fatal("no tp_oauth cookie")
	}
	to, _ := f.callback(f.authorize(loc), flow)
	if to != "/app" {
		t.Fatalf("redirect = %q", to)
	}
	if ch, camp := f.channel("touch@example.com"); ch != "hn" || camp == nil || *camp != "wave1" {
		t.Fatalf("channel %q, campaign %v", ch, camp)
	}
}
