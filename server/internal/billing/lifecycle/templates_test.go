package lifecycle

import (
	"strings"
	"testing"

	"todopia/server/internal/billing/ladder"
)

var testEnv = Envelope{From: "Dima from todopia <dima@todopia.example>", ReplyTo: "hello@todopia.app"}

func testData() Data {
	return Data{To: "a@example.com", AppURL: "https://todopia.app/app", UnsubscribeURL: "https://todopia.app/api/mail/unsubscribe?t=tok",
		Lifetime: ladder.StateOf(30), ProMonthly: 5.99, ProYearly: 48}
}

func TestTemplates(t *testing.T) {
	for _, k := range Kinds {
		m, err := Compose(k, testEnv, testData())
		if err != nil {
			t.Fatalf("%s: %v", k, err)
		}
		if m.From != testEnv.From || m.ReplyTo != testEnv.ReplyTo || m.To != "a@example.com" {
			t.Errorf("%s: envelope From %q Reply-To %q To %q", k, m.From, m.ReplyTo, m.To)
		}
		if m.HTML != "" || strings.Contains(m.Text, "<p") || strings.Contains(m.Text, "<br") {
			t.Errorf("%s: not plain text only: html %q", k, m.HTML)
		}
		if m.Subject == "" || m.Text == "" {
			t.Errorf("%s: empty subject or body", k)
		}
		all := strings.ToLower(m.From + m.ReplyTo + m.Subject + m.Text)
		if strings.Contains(all, "noreply") || strings.Contains(all, "no-reply") {
			t.Errorf("%s: mentions noreply", k)
		}
		hasLine := strings.Contains(m.Text, "https://todopia.app/api/mail/unsubscribe?t=tok")
		hasHeader := m.Headers["List-Unsubscribe"] == "<https://todopia.app/api/mail/unsubscribe?t=tok>" &&
			m.Headers["List-Unsubscribe-Post"] == "List-Unsubscribe=One-Click"
		want := k == KindPersonalHello || k == KindActivationDay1 || k == KindActivationDay3 || isQuiet(k)
		if hasLine != want || hasHeader != want {
			t.Errorf("%s: unsubscribe line %v, headers %v (%v), want %v", k, hasLine, hasHeader, m.Headers, want)
		}
		if !want && len(m.Headers) != 0 {
			t.Errorf("%s: headers %v, want none", k, m.Headers)
		}
		if !strings.HasSuffix(strings.SplitN(m.Text, "\n--\n", 2)[0], "Dima\n") {
			t.Errorf("%s: not signed by Dima:\n%s", k, m.Text)
		}
	}

	hello, _ := Compose(KindPersonalHello, testEnv, testData())
	if !strings.Contains(hello.Text, "Hi, I'm Dima, I made todopia. Can I help you get started?") {
		t.Errorf("personal body:\n%s", hello.Text)
	}

	// Both trial notices offer Lifetime Pro (the landing's name) with the seats left at its price, then Pro.
	for _, k := range []string{KindTrialEnding, KindTrialEnded} {
		m, _ := Compose(k, testEnv, testData())
		for _, want := range []string{
			"- Lifetime Pro: $59 once, yours for good. 20 left at this price, then $69.\n",
			"- Pro: $5.99 a month or $48 a year.\n",
		} {
			if !strings.Contains(m.Text, want) {
				t.Errorf("%s (30 sold: $59, 20 left) lacks %q:\n%s", k, want, m.Text)
			}
		}
		if strings.Contains(m.Text, "Founding") {
			t.Errorf("%s names the old Founding Lifetime:\n%s", k, m.Text)
		}
	}
	ended, _ := Compose(KindTrialEnded, testEnv, testData())
	for _, want := range []string{"Your data is safe", "export", "To keep editing"} {
		if !strings.Contains(ended.Text, want) {
			t.Errorf("trial ended lacks %q:\n%s", want, ended.Text)
		}
	}
	atCap := testData()
	atCap.Lifetime = ladder.StateOf(260)
	ending, _ := Compose(KindTrialEnding, testEnv, atCap)
	if !strings.Contains(ending.Text, "- Lifetime Pro: $149 once, yours for good. 240 left.\n") || strings.Contains(ending.Text, "then $") {
		t.Errorf("at the cap: no next price, every seat left (260 sold: 240 left):\n%s", ending.Text)
	}
	closed := testData()
	closed.Lifetime = ladder.StateOf(ladder.Seats)
	ending, _ = Compose(KindTrialEnding, testEnv, closed)
	if strings.Contains(ending.Text, "Lifetime") || !strings.Contains(ending.Text, "Pro: $5.99") {
		t.Errorf("a closed ladder offers no Lifetime:\n%s", ending.Text)
	}

	noLink := testData()
	noLink.UnsubscribeURL = ""
	if _, err := Compose(KindActivationDay1, testEnv, noLink); err == nil {
		t.Error("an activation mail without its unsubscribe link composed")
	}
	if _, err := Compose("newsletter", testEnv, testData()); err == nil {
		t.Error("an unknown kind composed")
	}
}
