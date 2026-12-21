package lifecycle

import (
	"fmt"
	"strconv"
	"strings"
	"time"

	"todopia/server/internal/billing/ladder"
	"todopia/server/internal/platform/mail"
)

// PersonalLine is the personal mail's sentence (the strategy's text, billing spec §5.8).
const PersonalLine = "Hi, I'm Dima, I made todopia. Can I help you get started?"

// HonestyLine follows PersonalLine in the hello (retention spec Part 1): the mail is automated, the replies are read
// by a person.
const HonestyLine = "Yes, this e-mail is automated. But when you hit reply, it comes straight to me, and I read every one."

// NudgeUTM is the query that tags a quiet nudge's app link (retention spec Part 1), the kind as the campaign: no
// pixel, no click redirect, the funnel reads UTM on the visit.
func NudgeUTM(kind string) string {
	return "?utm_source=email&utm_medium=nudge&utm_campaign=" + kind
}

// Envelope is who the mail is from: the owner's own address (TP_MAIL_PERSONAL_FROM, as "Dima from todopia
// <…>") and the Reply-To (TP_MAIL_REPLY_TO, hello@todopia.app). Never noreply.
type Envelope struct {
	From, ReplyTo string
}

// Data fills a template.
type Data struct {
	To string
	// AppURL is where the app opens (TP_PUBLIC_ORIGIN + "/app"; the quiet nudges' with NudgeUTM(kind), so the funnel tells
	// their visits apart).
	AppURL string
	// UnsubscribeURL is the account's signed one-click opt-out; the personal and activation mail carry it (in the
	// body's last line and as List-Unsubscribe), the trial notices never.
	UnsubscribeURL string
	// Lifetime is the Founding Lifetime's ladder at send time (the trial and pass notices' offer: its price, the seats
	// left and the next price); YearPass the year pass's price in US dollars (ADR 0088: no subscription is offered).
	Lifetime ladder.State
	YearPass float64
	// EndsAt is the end of access a pass notice names.
	EndsAt time.Time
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
			HonestyLine + "\n\n" +
			"Stuck on something, or missing a feature? Reply with one line, and I'll help.\n\n" +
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
	case KindQuietDay3:
		subject = "A plan for tomorrow, in two minutes"
		body = "Hi,\n\n" +
			"A plan for tomorrow takes two minutes. Here's the small version of how I plan.\n\n" +
			"Tonight, open todopia and put three things at the top of tomorrow, in the strip above the hours. " +
			"Click it and type. No times, no schedule.\n\n" +
			"Tomorrow, do them in any order. Didn't get to one? Drag it to the next day.\n\n" +
			d.AppURL + "\n\n" +
			"Will you try it tonight?\n\n" +
			"Dima\n"
	case KindQuietDay6:
		subject = "One key for everything in todopia"
		body = "Hi,\n\n" +
			"One thing that's easy to miss in todopia: on a computer, press ⌘K (Ctrl+K on Windows).\n\n" +
			"Then type what you want: \"theme\", \"weather\", \"import\", \"week view\". Every action and every setting " +
			"is in there, so you never dig through menus.\n\n" +
			"TickTick doesn't have it. I missed it for two years, so todopia has it.\n\n" +
			d.AppURL + "\n\n" +
			"What will you type first?\n\n" +
			"Dima\n"
	case KindQuietDay9:
		subject = "Can I ask you one thing?"
		body = "Hi,\n\n" +
			"Yes, a robot sent this e-mail. But if you hit reply, a human reads it: me.\n\n" +
			"You joined todopia a little over a week ago, and it's been a couple of days since you opened it. " +
			"No pressure, I'd just like to know one thing.\n\n" +
			"What's the one thing missing for you?\n\n" +
			"One line is enough. And if you only want another look, it's all still here:\n\n" +
			d.AppURL + "\n\n" +
			"Dima\n"
	case KindTrialEnding:
		subject = "Your todopia trial ends in 3 days"
		body = "Hi,\n\n" +
			"Your todopia trial ends in 3 days. To keep planning without a break, pick a plan in the app:\n\n" +
			offer(d, "One year") + "\n" +
			d.AppURL + "\n\n" +
			"Whatever you choose, your data stays yours.\n\n" +
			"Dima\n"
	case KindTrialEnded:
		subject = "Your todopia trial has ended. Your data is safe"
		body = "Hi,\n\n" +
			"Your todopia trial has ended. Your data is safe: every task, list and note is still there, and you can " +
			"open, read and export it any time.\n\n" +
			"To keep editing, pick a plan in the app:\n\n" +
			offer(d, "One year") + "\n" +
			d.AppURL + "\n\n" +
			"Questions? Just reply.\n\n" +
			"Dima\n"
	case KindPassEnding:
		subject = "Your todopia year ends in 7 days"
		body = "Hi,\n\n" +
			"Your todopia year ends on " + d.EndsAt.UTC().Format("2 January 2006") + ". Nothing renews by itself, and no card " +
			"is charged. To keep planning without a break, pick what's next in the app:\n\n" +
			offer(d, "Another year") + "\n" +
			d.AppURL + "\n\n" +
			"Whatever you choose, your data stays yours.\n\n" +
			"Dima\n"
	case KindPassEnded:
		subject = "Your todopia year has ended. Your data is safe"
		body = "Hi,\n\n" +
			"Your todopia year has ended. Your data is safe: every task, list and note is still there, and you can " +
			"open, read and export it any time.\n\n" +
			"To keep editing, pick what's next in the app:\n\n" +
			offer(d, "Another year") + "\n" +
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

// offer is the trial and pass notices' plans: Lifetime Pro (the landing's name for the Founding Lifetime) at the
// ladder's price with the seats left at it and the next price, while seats are left; then a year, once, named year
// ("One year", "Another year"). At the cap there is no next price, and the seats left are every seat left.
func offer(d Data, year string) string {
	var b strings.Builder
	if l := d.Lifetime; !l.Closed {
		b.WriteString("- Lifetime Pro: $" + strconv.Itoa(l.Price) + " once, yours for good. " + strconv.Itoa(l.Left) + " left")
		if l.Next != nil {
			b.WriteString(" at this price, then $" + strconv.Itoa(*l.Next))
		}
		b.WriteString(".\n")
	}
	b.WriteString("- " + year + ": $" + usd(d.YearPass) + " once, no subscription.\n")
	return b.String()
}

func usd(v float64) string { return strconv.FormatFloat(v, 'f', -1, 64) }
