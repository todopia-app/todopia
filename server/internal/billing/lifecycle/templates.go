package lifecycle

import (
	"fmt"
	"strconv"
	"strings"

	"todopia/server/internal/billing/ladder"
	"todopia/server/internal/platform/mail"
)

// PersonalLine is the personal mail's sentence (the strategy's text, billing spec §5.8).
const PersonalLine = "Hi, I'm Dima, I made todopia. Can I help you get started?"

// Envelope is who the mail is from: the owner's own address (TP_MAIL_PERSONAL_FROM, as "Dima from todopia
// <…>") and the Reply-To (TP_MAIL_REPLY_TO, hello@todopia.app). Never noreply.
type Envelope struct {
	From, ReplyTo string
}

// Data fills a template.
type Data struct {
	To string
	// AppURL is where the app opens (TP_PUBLIC_ORIGIN + "/app").
	AppURL string
	// UnsubscribeURL is the account's signed one-click opt-out; the personal and activation mail carry it (in the
	// body's last line and as List-Unsubscribe), the trial notices never.
	UnsubscribeURL string
	// Lifetime is the Founding Lifetime's ladder at send time (the trial notices' offer: its price, the seats left and
	// the next price); Pro's prices in US dollars.
	Lifetime              ladder.State
	ProMonthly, ProYearly float64
}

// Unsubscribable reports whether kind carries the opt-out (the personal and activation mail).
func Unsubscribable(kind string) bool {
	return kind == KindPersonalHello || kind == KindActivationDay1 || kind == KindActivationDay3 || isQuiet(kind)
}

// Compose is kind's message: plain text only, from env.
func Compose(kind string, env Envelope, d Data) (mail.Message, error) {
	var subject, body string
	switch kind {
	case KindPersonalHello:
		subject = "Can I help you get started?"
		body = PersonalLine + "\n\n" +
			"If anything is unclear or missing, just reply to this e-mail. It comes straight to me, and I read every one.\n\n" +
			"Dima\n"
	case KindActivationDay1:
		subject = "Your first plan in todopia"
		body = "Hi,\n\n" +
			"You signed up for todopia yesterday, and your calendar is still empty. The quickest start: open the " +
			"calendar and drag across an empty hour. That's a task, with its time.\n\n" +
			"Coming from TickTick? Settings → Import brings your tasks over in seconds.\n\n" +
			d.AppURL + "\n\n" +
			"If something got in the way, reply and tell me.\n\n" +
			"Dima\n"
	case KindActivationDay3:
		subject = "Is todopia working for you?"
		body = "Hi,\n\n" +
			"It's been three days since you joined todopia. If it hasn't clicked yet, I'd really like to know why: " +
			"just reply, even with one line.\n\n" +
			"A one-minute start: press C for a new task, give it a time, and it lands on your calendar.\n\n" +
			d.AppURL + "\n\n" +
			"Dima\n"
	case KindQuietDay3, KindQuietDay6, KindQuietDay9:
		// PLACEHOLDER: Task 2 of the retention-mail plan writes the owner-approved texts.
		subject = "todopia " + kind
		body = "Hi,\n\n" + d.AppURL + "\n\nDima\n"
	case KindTrialEnding:
		subject = "Your todopia trial ends in 3 days"
		body = "Hi,\n\n" +
			"Your todopia trial ends in 3 days. To keep planning without a break, pick a plan in the app:\n\n" +
			offer(d) + "\n" +
			d.AppURL + "\n\n" +
			"Whatever you choose, your data stays yours.\n\n" +
			"Dima\n"
	case KindTrialEnded:
		subject = "Your todopia trial has ended. Your data is safe"
		body = "Hi,\n\n" +
			"Your todopia trial has ended. Your data is safe: every task, list and note is still there, and you can " +
			"open, read and export it any time.\n\n" +
			"To keep editing, pick a plan in the app:\n\n" +
			offer(d) + "\n" +
			d.AppURL + "\n\n" +
			"Questions? Just reply.\n\n" +
			"Dima\n"
	default:
		return mail.Message{}, fmt.Errorf("lifecycle: unknown kind %q", kind)
	}
	m := mail.Message{To: d.To, Subject: subject, From: env.From, ReplyTo: env.ReplyTo}
	if Unsubscribable(kind) {
		if d.UnsubscribeURL == "" {
			return mail.Message{}, fmt.Errorf("lifecycle: %s needs an unsubscribe link", kind)
		}
		body += "\n--\nDon't want these e-mails from me? Unsubscribe: " + d.UnsubscribeURL + "\n"
		m.Headers = map[string]string{
			"List-Unsubscribe":      "<" + d.UnsubscribeURL + ">",
			"List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
		}
	}
	m.Text = body
	return m, nil
}

// offer is the trial notices' plans: Lifetime Pro (the landing's name for the Founding Lifetime) at the ladder's price
// with the seats left at it and the next price, while seats are left; then Pro. At the cap there is no next price, and
// the seats left are every seat left.
func offer(d Data) string {
	var b strings.Builder
	if l := d.Lifetime; !l.Closed {
		b.WriteString("- Lifetime Pro: $" + strconv.Itoa(l.Price) + " once, yours for good. " + strconv.Itoa(l.Left) + " left")
		if l.Next != nil {
			b.WriteString(" at this price, then $" + strconv.Itoa(*l.Next))
		}
		b.WriteString(".\n")
	}
	b.WriteString("- Pro: $" + usd(d.ProMonthly) + " a month or $" + usd(d.ProYearly) + " a year.\n")
	return b.String()
}

func usd(v float64) string { return strconv.FormatFloat(v, 'f', -1, 64) }
