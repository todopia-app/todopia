package account

import (
	"strings"
	"testing"

	"todopia/server/internal/platform/site"
)

// The no-account notice names the instance's own site; production's text is unchanged.
func TestNoAccountMailNamesTheOrigin(t *testing.T) {
	const wantText = `Someone, probably you, asked to reset the todopia password for this email address, but no todopia account uses this address.

If you meant to create an account, sign up at todopia.app with this address. If you have an account under another address, reset the password for that one.

If it was not you, you can ignore this email.
`
	const wantHTML = `<p>Someone, probably you, asked to reset the todopia password for this email address, but no todopia account uses this address.</p>
<p>If you meant to create an account, sign up at todopia.app with this address. If you have an account under another address, reset the password for that one.</p>
<p>If it was not you, you can ignore this email.</p>
`
	for _, origin := range []string{"https://todopia.app", ""} {
		m, err := noAccountMail.render("a@example.com", codeData("123456", site.NewTodopia(origin)))
		if err != nil {
			t.Fatal(err)
		}
		if m.Text != wantText || m.HTML != wantHTML {
			t.Errorf("origin %q changed production's text:\n%q\n%q", origin, m.Text, m.HTML)
		}
	}
	m, err := noAccountMail.render("a@example.com", codeData("123456", site.NewTodopia("http://localhost:8080")))
	if err != nil {
		t.Fatal(err)
	}
	for _, body := range []string{m.Text, m.HTML} {
		if !strings.Contains(body, "sign up at localhost:8080 with this address") || strings.Contains(body, "todopia.app") {
			t.Errorf("self-host text = %q", body)
		}
	}
}

// Chill Planner's mail is its own: its name, its sender, its host; todopia is not in it.
func TestMailOfTheOtherSite(t *testing.T) {
	chill := site.NewChill("https://chillplanner.com", "Chill Planner <hi@chillplanner.com>")
	for name, tpl := range map[string]mailTemplate{"signup": signupMail, "reset": resetMail, "delete": deleteMail, "exists": existsMail,
		"no account": noAccountMail, "signin": signInMail} {
		m, err := tpl.render("a@example.com", codeData("123456", chill))
		if err != nil {
			t.Fatal(err)
		}
		if all := m.Subject + m.Text + m.HTML; strings.Contains(all, "todopia") || !strings.Contains(all, "Chill Planner") {
			t.Errorf("%s: %q", name, all)
		}
		if m.From != "Chill Planner <hi@chillplanner.com>" {
			t.Errorf("%s: from %q", name, m.From)
		}
	}
}
