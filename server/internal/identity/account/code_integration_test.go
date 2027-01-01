//go:build integration

package account_test

import (
	"errors"
	"testing"
	"time"

	"todopia/server/internal/identity/account"
	"todopia/server/internal/identity/attribution"
	"todopia/server/internal/identity/emailcode"
)

// Sign-in by a code alone (ADR 0111).

func TestCodeMakesAnAccountThenSignsIntoIt(t *testing.T) {
	t.Parallel()
	e := setup(t)
	if err := e.svc.RequestCode(e.ctx, " Ana@Example.com "); err != nil {
		t.Fatal(err)
	}
	if n := e.count(t, `SELECT count(*) FROM app_user`); n != 0 {
		t.Fatalf("accounts before the code is proved = %d", n)
	}
	first, err := e.svc.VerifyCode(e.ctx, "ana@example.com", e.mail.code(t), attribution.Touch{})
	if err != nil || !first.Created || first.Me.HasPassword || first.Token == "" || len(e.created) != 1 {
		t.Fatalf("first = %+v, %v", first, err)
	}
	e.clk.advance(time.Hour)
	if err := e.svc.RequestCode(e.ctx, "ana@example.com"); err != nil {
		t.Fatal(err)
	}
	again, err := e.svc.VerifyCode(e.ctx, "ana@example.com", e.mail.code(t), attribution.Touch{})
	if err != nil || again.Created || again.Me.UserID != first.Me.UserID || again.Token == first.Token || len(e.created) != 1 {
		t.Fatalf("again = %+v, %v", again, err)
	}
}

// Nobody gets in without the code of that very address and purpose, and a code works once.
func TestCodeIsTheOnlyProof(t *testing.T) {
	t.Parallel()
	e := setup(t)
	owner := e.signUp(t, "owner@example.com")
	if err := e.svc.RequestCode(e.ctx, "owner@example.com"); err != nil {
		t.Fatal(err)
	}
	code := e.mail.code(t)
	wrong := "000000"
	if code == wrong {
		wrong = "000001"
	}
	if _, err := e.svc.VerifyCode(e.ctx, "owner@example.com", wrong, attribution.Touch{}); !errors.Is(err, emailcode.ErrInvalid) {
		t.Fatalf("a wrong code = %v", err)
	}
	if _, err := e.svc.VerifyCode(e.ctx, "other@example.com", code, attribution.Touch{}); !errors.Is(err, emailcode.ErrExpired) {
		t.Fatalf("another address's code = %v", err)
	}
	if _, err := e.svc.ConfirmReset(e.ctx, "owner@example.com", code, pw); !errors.Is(err, emailcode.ErrExpired) {
		t.Fatalf("a sign-in code as a reset code = %v", err)
	}
	r, err := e.svc.VerifyCode(e.ctx, "owner@example.com", code, attribution.Touch{})
	if err != nil || r.Me.UserID != owner.Me.UserID || !r.Me.HasPassword {
		t.Fatalf("the right code = %+v, %v", r, err)
	}
	if _, err := e.svc.VerifyCode(e.ctx, "owner@example.com", code, attribution.Touch{}); !errors.Is(err, emailcode.ErrExpired) {
		t.Fatalf("the same code twice = %v", err)
	}
}

// The answer and the mail are the same for an address with an account and one without.
func TestCodeDoesNotTellWhoHasAnAccount(t *testing.T) {
	t.Parallel()
	e := setup(t)
	e.signUp(t, "known@example.com")
	subjects := map[string]string{}
	for _, email := range []string{"known@example.com", "unknown@example.com"} {
		if err := e.svc.RequestCode(e.ctx, email); err != nil {
			t.Fatal(err)
		}
		m, code := e.mail.last(t), e.mail.code(t)
		subjects[email] = m.Subject[:len(m.Subject)-len("123 456")]
		if len(code) != 6 {
			t.Fatalf("no code in %q", m.Subject)
		}
	}
	if subjects["known@example.com"] != subjects["unknown@example.com"] {
		t.Fatalf("subjects = %v", subjects)
	}
	var rl *account.RateLimitedError
	if err := e.svc.RequestCode(e.ctx, "known@example.com"); !errors.As(err, &rl) {
		t.Fatalf("a second code at once = %v, want the limit of every code mail", err)
	}
}
