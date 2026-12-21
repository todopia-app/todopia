package lifecycle

import (
	"strings"
	"testing"
	"time"

	"todopia/server/internal/billing/ladder"
)

var testEnv = Envelope{From: "Dima from todopia <dima@todopia.example>", ReplyTo: "hello@todopia.app"}

func testData() Data {
	return Data{To: "a@example.com", AppURL: "https://todopia.app/app", UnsubscribeURL: "https://todopia.app/api/mail/unsubscribe?t=tok",
		Lifetime: ladder.StateOf(30), YearPass: 29, EndsAt: time.Date(2027, 12, 21, 10, 0, 0, 0, time.UTC)}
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

	// Both trial notices offer Lifetime Pro (the landing's name) with the seats left at its price, then one year, once
	// (ADR 0088: no subscription is sold).
	for _, k := range []string{KindTrialEnding, KindTrialEnded} {
		m, _ := Compose(k, testEnv, testData())
		for _, want := range []string{
			"- Lifetime Pro: $59 once, yours for good. 20 left at this price, then $69.\n",
			"- One year: $29 once, no subscription.\n",
		} {
			if !strings.Contains(m.Text, want) {
				t.Errorf("%s (30 sold: $59, 20 left) lacks %q:\n%s", k, want, m.Text)
			}
		}
		if strings.Contains(m.Text, "Founding") {
			t.Errorf("%s names the old Founding Lifetime:\n%s", k, m.Text)
		}
		if strings.Contains(m.Text, "$5.99") || strings.Contains(m.Text, "a month") {
			t.Errorf("%s offers a subscription:\n%s", k, m.Text)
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
	if strings.Contains(ending.Text, "Lifetime") || !strings.Contains(ending.Text, "- One year: $29 once") {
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

// The quiet nudges (retention spec Part 1) and the hello's honesty line: one idea per mail, each with the app link and
// the opt-out.
func TestTemplatesQuiet(t *testing.T) {
	d := testData()
	d.AppURL = "https://todopia.app/app?utm_source=email&utm_medium=nudge&utm_campaign=quiet_day3"
	optOut := "\n--\nDon't want these e-mails from me? Unsubscribe: " + d.UnsubscribeURL + "\n"
	subjects := map[string]string{}
	for _, k := range []string{KindQuietDay3, KindQuietDay6, KindQuietDay9} {
		m, err := Compose(k, testEnv, d)
		if err != nil {
			t.Fatalf("%s: %v", k, err)
		}
		if m.Subject == "" || strings.Contains(m.Subject, k) {
			t.Errorf("%s: subject %q", k, m.Subject)
		}
		if other, ok := subjects[m.Subject]; ok {
			t.Errorf("%s: same subject as %s: %q", k, other, m.Subject)
		}
		subjects[m.Subject] = k
		if !strings.Contains(m.Text, d.AppURL+"\n") {
			t.Errorf("%s: no app link %q:\n%s", k, d.AppURL, m.Text)
		}
		if !strings.HasSuffix(m.Text, optOut) {
			t.Errorf("%s: does not end with the opt-out line:\n%s", k, m.Text)
		}
		if m.Headers["List-Unsubscribe"] != "<"+d.UnsubscribeURL+">" {
			t.Errorf("%s: List-Unsubscribe %q", k, m.Headers["List-Unsubscribe"])
		}
		if !strings.Contains(strings.ReplaceAll(m.Text, d.AppURL, ""), "?") {
			t.Errorf("%s: asks the reader nothing:\n%s", k, m.Text)
		}
	}
	if m, _ := Compose(KindQuietDay6, testEnv, d); !strings.Contains(m.Text, "⌘K") {
		t.Errorf("day 6's trick is the command palette:\n%s", m.Text)
	}

	hello, _ := Compose(KindPersonalHello, testEnv, testData())
	if !strings.HasPrefix(hello.Text, PersonalLine+"\n\n"+HonestyLine+"\n") {
		t.Errorf("hello does not open with the personal line, then the honesty line:\n%s", hello.Text)
	}
}

// The year pass notices (pay once, ADR 0088): the date the access ends, nothing renews by itself, then Lifetime at the
// ladder's price and another year.
func TestTemplatesPass(t *testing.T) {
	ending, err := Compose(KindPassEnding, testEnv, testData())
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{"21 December 2027", "Nothing renews by itself",
		"- Lifetime Pro: $59 once, yours for good. 20 left at this price, then $69.\n", "- Another year: $29 once, no subscription.\n"} {
		if !strings.Contains(ending.Text, want) {
			t.Errorf("pass ending lacks %q:\n%s", want, ending.Text)
		}
	}
	ended, err := Compose(KindPassEnded, testEnv, testData())
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{"Your data is safe", "export", "To keep editing", "- Another year: $29 once, no subscription.\n"} {
		if !strings.Contains(ended.Text, want) {
			t.Errorf("pass ended lacks %q:\n%s", want, ended.Text)
		}
	}
	if ending.Subject == ended.Subject {
		t.Errorf("the two pass notices share a subject: %q", ending.Subject)
	}
}
