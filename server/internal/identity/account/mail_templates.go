package account

import (
	"bytes"
	"fmt"
	htmltemplate "html/template"
	"net/url"
	texttemplate "text/template"
	"time"

	"todopia/server/internal/identity/emailcode"
	pmail "todopia/server/internal/platform/mail"
	"todopia/server/internal/platform/site"
)

// mailTemplate is one email's copy: subject, plain text and minimal HTML. Each is a Go
// template over mailData.
type mailTemplate struct {
	subject *texttemplate.Template
	text    *texttemplate.Template
	html    *htmltemplate.Template
}

// mailData fills the templates. Code is shown grouped, "123 456" (spec §3.2).
type mailData struct {
	Code    string
	Minutes int
	// Name is the site's product name, Site its host (from its public origin), named where an email points to the app.
	Name, Site string
	// from is the site's sender; "" = the default.
	from string
}

func newMailTemplate(name, subject, text, html string) mailTemplate {
	return mailTemplate{
		subject: texttemplate.Must(texttemplate.New(name + ".subject").Parse(subject)),
		text:    texttemplate.Must(texttemplate.New(name + ".text").Parse(text)),
		html:    htmltemplate.Must(htmltemplate.New(name + ".html").Parse(html)),
	}
}

var (
	signupMail = newMailTemplate("signup",
		`Your {{.Name}} code: {{.Code}}`,
		`Your {{.Name}} code is {{.Code}}.

Enter it to finish creating your account. It expires in {{.Minutes}} minutes.

If you did not try to sign up for {{.Name}}, you can ignore this email.
`,
		`<p>Your {{.Name}} code is <strong>{{.Code}}</strong>.</p>
<p>Enter it to finish creating your account. It expires in {{.Minutes}} minutes.</p>
<p>If you did not try to sign up for {{.Name}}, you can ignore this email.</p>
`)

	resetMail = newMailTemplate("reset",
		`Reset your {{.Name}} password: {{.Code}}`,
		`Your code to reset your {{.Name}} password is {{.Code}}.

Enter it to choose a new password. It expires in {{.Minutes}} minutes. Resetting signs you out everywhere.

If you did not ask to reset your password, you can ignore this email; your password stays the same.
`,
		`<p>Your code to reset your {{.Name}} password is <strong>{{.Code}}</strong>.</p>
<p>Enter it to choose a new password. It expires in {{.Minutes}} minutes. Resetting signs you out everywhere.</p>
<p>If you did not ask to reset your password, you can ignore this email; your password stays the same.</p>
`)

	deleteMail = newMailTemplate("delete",
		`Confirm deleting your {{.Name}} account: {{.Code}}`,
		`Your code to confirm deleting your {{.Name}} account is {{.Code}}.

Deleting removes your account with all its lists and tasks, and cannot be undone. The code expires in {{.Minutes}} minutes.

If you did not ask to delete your account, ignore this email and consider changing your password.
`,
		`<p>Your code to confirm deleting your {{.Name}} account is <strong>{{.Code}}</strong>.</p>
<p>Deleting removes your account with all its lists and tasks, and cannot be undone. The code expires in {{.Minutes}} minutes.</p>
<p>If you did not ask to delete your account, ignore this email and consider changing your password.</p>
`)

	// existsMail answers a sign-up for an email that already has an account. It must never
	// show {{.Code}}: the code issued with it exists only so a wrong guess answers like a
	// real one. It goes through the same send path and budget as a code email.
	existsMail = newMailTemplate("exists",
		`You already have a {{.Name}} account`,
		`Someone, probably you, tried to create a {{.Name}} account with this email address, but it already has one.

Sign in instead, or reset your password if you forgot it.

If it was not you, you can ignore this email.
`,
		`<p>Someone, probably you, tried to create a {{.Name}} account with this email address, but it already has one.</p>
<p>Sign in instead, or reset your password if you forgot it.</p>
<p>If it was not you, you can ignore this email.</p>
`)

	// noAccountMail answers a password reset for an email with no account (ruling R29). Like
	// existsMail it must never show {{.Code}}; it goes through the same send path and budget
	// as the reset code, so timing and mail failures match.
	noAccountMail = newMailTemplate("no-account",
		`Reset your {{.Name}} password`,
		`Someone, probably you, asked to reset the {{.Name}} password for this email address, but no {{.Name}} account uses this address.

If you meant to create an account, sign up at {{.Site}} with this address. If you have an account under another address, reset the password for that one.

If it was not you, you can ignore this email.
`,
		`<p>Someone, probably you, asked to reset the {{.Name}} password for this email address, but no {{.Name}} account uses this address.</p>
<p>If you meant to create an account, sign up at {{.Site}} with this address. If you have an account under another address, reset the password for that one.</p>
<p>If it was not you, you can ignore this email.</p>
`)

	// signInMail is the whole sign-in on a site without passwords; it is the same for a known and an unknown address.
	signInMail = newMailTemplate("signin",
		`Your {{.Name}} code: {{.Code}}`,
		`Your code to sign in to {{.Name}} is {{.Code}}.

It expires in {{.Minutes}} minutes.

If you did not ask for it, you can ignore this email: nobody gets in without the code.
`,
		`<p>Your code to sign in to {{.Name}} is <strong>{{.Code}}</strong>.</p>
<p>It expires in {{.Minutes}} minutes.</p>
<p>If you did not ask for it, you can ignore this email: nobody gets in without the code.</p>
`)
)

// render builds the message to to.
func (t mailTemplate) render(to string, d mailData) (pmail.Message, error) {
	var subject, text, html bytes.Buffer
	for _, step := range []func() error{
		func() error { return t.subject.Execute(&subject, d) },
		func() error { return t.text.Execute(&text, d) },
		func() error { return t.html.Execute(&html, d) },
	} {
		if err := step(); err != nil {
			return pmail.Message{}, fmt.Errorf("account: render mail: %w", err)
		}
	}
	return pmail.Message{From: d.from, To: to, Subject: subject.String(), Text: text.String(), HTML: html.String()}, nil
}

// codeData groups a 6-digit code as "123 456".
func codeData(code string, s site.Site) mailData {
	return mailData{Code: code[:3] + " " + code[3:], Minutes: int(emailcode.Lifetime / time.Minute), Name: s.Name, Site: hostOf(s.Origin),
		from: s.MailFrom}
}

// defaultSite is named when no public origin is configured (the todopia cloud).
const defaultSite = "todopia.app"

// hostOf is the host of the public origin (todopia.app for https://todopia.app,
// localhost:8080 for a laptop self-host); defaultSite when there is no usable origin.
func hostOf(origin string) string {
	if u, err := url.Parse(origin); err == nil && u.Host != "" {
		return u.Host
	}
	return defaultSite
}
