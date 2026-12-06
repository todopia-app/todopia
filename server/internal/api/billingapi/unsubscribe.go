package billingapi

import (
	"context"
	"errors"
	"html"
	"net/http"
	"net/url"
	"strings"

	"todopia/server/internal/billing/lifecycle"
)

// Unsubscriber checks an opt-out token and turns its account's lifecycle mail off (*lifecycle.Unsubscriber).
type Unsubscriber interface {
	Check(token string) error
	Unsubscribe(ctx context.Context, token string) error
}

// The pages are plain semantic HTML: Caddy's CSP allows no inline style.
const pageHead = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
`

const confirmPage = pageHead + `<title>Unsubscribe · todopia</title></head>
<body><main>
<h1>Unsubscribe from my e-mails?</h1>
<p>No more tips or check-ins from me. Notices about your account, such as your trial ending, still arrive.</p>
<form method="post" action="%ACTION%"><button type="submit">Unsubscribe</button></form>
</main></body></html>
`

const unsubscribedPage = pageHead + `<title>Unsubscribed · todopia</title></head>
<body><main>
<h1>You're unsubscribed</h1>
<p>No more tips or check-ins from me. Notices about your account, such as your trial ending, still arrive.</p>
<p>Dima, todopia</p>
</main></body></html>
`

const badLinkPage = pageHead + `<title>Link not valid · todopia</title></head>
<body><main>
<h1>This link is not valid</h1>
<p>Reply to any of my e-mails and I'll take you off the list by hand.</p>
</main></body></html>
`

const failedPage = pageHead + `<title>Try again · todopia</title></head>
<body><main>
<h1>Something went wrong</h1>
<p>Please open the link again in a minute.</p>
</main></body></html>
`

// unsubscribe is the lifecycle mail's opt-out (billing spec §5.8). GET (and HEAD: a link scanner's fetch) changes
// nothing: a good token gets a confirm form that posts to the same URL. POST — the form's button or the mail
// client's one-click (RFC 8058, List-Unsubscribe-Post) — sets app_user.lifecycle_mail_off for the token's account.
// A token this server did not sign is 400 and changes nothing. No session: the token is the proof.
func (a *api) unsubscribe(w http.ResponseWriter, r *http.Request) {
	h := w.Header()
	h.Set("Cache-Control", "no-store")
	h.Set("Content-Type", "text/html; charset=utf-8")
	h.Set("Referrer-Policy", "no-referrer") // the token is in the URL
	token := r.URL.Query().Get("t")
	if r.Method != http.MethodPost {
		if a.d.Unsubscribe.Check(token) != nil {
			page(w, http.StatusBadRequest, badLinkPage)
			return
		}
		action := html.EscapeString("?t=" + url.QueryEscape(token))
		page(w, http.StatusOK, strings.Replace(confirmPage, "%ACTION%", action, 1))
		return
	}
	err := a.d.Unsubscribe.Unsubscribe(r.Context(), token)
	switch {
	case err == nil:
		page(w, http.StatusOK, unsubscribedPage)
	case errors.Is(err, lifecycle.ErrBadToken):
		page(w, http.StatusBadRequest, badLinkPage)
	default:
		if r.Context().Err() == nil {
			a.d.Log.ErrorContext(r.Context(), "billingapi: unsubscribe failed", "err", err)
		}
		page(w, http.StatusInternalServerError, failedPage)
	}
}

func page(w http.ResponseWriter, status int, body string) {
	w.WriteHeader(status)
	_, _ = w.Write([]byte(body))
}
