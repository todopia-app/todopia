package authapi

import (
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"todopia/server/internal/identity/account"
	"todopia/server/internal/identity/emailcode"
	"todopia/server/internal/identity/password"
)

// TestErrorMapping pins the error -> status/code table of spec §5.2, wrapped errors included.
func TestErrorMapping(t *testing.T) {
	a := &api{d: Deps{Log: slog.New(slog.NewTextHandler(io.Discard, nil))}}
	for _, tc := range []struct {
		err    error
		status int
		code   string
	}{
		{account.ErrInvalidEmail, 400, "invalid_email"},
		{password.ErrWeak, 400, "weak_password"},
		{emailcode.ErrInvalid, 400, "invalid_code"},
		{emailcode.ErrExpired, 400, "code_expired"},
		{fmt.Errorf("wrapped: %w", account.ErrInvalidCredentials), 401, "invalid_credentials"},
		{account.ErrAccountExists, 409, "account_exists"},
		{account.ErrNoPassword, 409, "no_password"},
		{account.ErrLastMethod, 409, "last_method"},
		{account.ErrUnknownProvider, 404, "not_found"},
		{account.ErrMailFailed, 503, "mail_failed"},
		{&account.RateLimitedError{RetryAfter: 1500 * time.Millisecond}, 429, "rate_limited"},
		{errors.New("database down"), 503, "unavailable"},
	} {
		rec := httptest.NewRecorder()
		a.fail(rec, httptest.NewRequestWithContext(t.Context(), "POST", "/api/auth/signin", nil), tc.err)
		if rec.Code != tc.status || strings.TrimSpace(rec.Body.String()) != `{"error":"`+tc.code+`"}` {
			t.Errorf("%v -> %d %s, want %d %s", tc.err, rec.Code, rec.Body, tc.status, tc.code)
		}
	}
}

func TestRetryAfterRoundsUp(t *testing.T) {
	for _, tc := range []struct {
		d    time.Duration
		want string
	}{
		{0, "1"},
		{time.Nanosecond, "1"},
		{time.Second, "1"},
		{1500 * time.Millisecond, "2"},
		{59*time.Second + 1, "60"},
	} {
		rec := httptest.NewRecorder()
		tooMany(rec, tc.d)
		if got := rec.Header().Get("Retry-After"); got != tc.want || rec.Code != 429 {
			t.Errorf("%v -> %d Retry-After %q, want %q", tc.d, rec.Code, got, tc.want)
		}
	}
}
