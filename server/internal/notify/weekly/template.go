package weekly

import (
	"bytes"
	"embed"
	"errors"
	htmltemplate "html/template"
	"strconv"
	"strings"
	texttemplate "text/template"
	"time"

	"todopia/server/internal/platform/mail"
)

// UTM tags the report's app link (spec Part 2): no pixel, no click redirect; the
// funnel reads UTM on the visit.
const UTM = "?utm_source=email&utm_medium=weekly&utm_campaign=weekly"

// Voice is who the report speaks as. Personal (hosted, TP_MAIL_PERSONAL_FROM set)
// signs it "— Dima" with a P.S. asking for a reply; otherwise (self-host) it has no
// personal line and is signed "todopia". From and ReplyTo go to the message as they are.
type Voice struct {
	Personal      bool
	From, ReplyTo string
}

//go:embed report.html.tmpl report.txt.tmpl
var templates embed.FS

var (
	htmlReport = htmltemplate.Must(htmltemplate.ParseFS(templates, "report.html.tmpl"))
	textReport = texttemplate.Must(texttemplate.ParseFS(templates, "report.txt.tmpl"))
)

// Subject is the report's subject for the week starting at week (a local Monday
// midnight): "Your week in todopia · Dec 8 – 14", the month repeated across a month
// boundary ("Nov 30 – Dec 6").
func Subject(week time.Time) string { return "Your week in todopia · " + weekRange(week) }

func weekRange(start time.Time) string {
	end := start.AddDate(0, 0, 6)
	if end.Month() == start.Month() {
		return start.Format("Jan 2") + " – " + end.Format("2")
	}
	return start.Format("Jan 2") + " – " + end.Format("Jan 2")
}

// Render is the report of s for the week starting at week: HTML (table layout,
// inline styles) with a plain-text alternative, List-Unsubscribe headers for
// unsubscribeURL, and the button to appURL (the app's address, e.g.
// https://todopia.app/app) with UTM. To and IdempotencyKey are the caller's.
func Render(s Stats, v Voice, week time.Time, appURL, unsubscribeURL string) (mail.Message, error) {
	if appURL == "" || unsubscribeURL == "" {
		return mail.Message{}, errors.New("weekly: render needs the app and unsubscribe links")
	}
	d := newView(s, v, week, appURL+UTM, unsubscribeURL)
	var h, t bytes.Buffer
	if err := htmlReport.Execute(&h, d); err != nil {
		return mail.Message{}, err
	}
	if err := textReport.Execute(&t, d); err != nil {
		return mail.Message{}, err
	}
	return mail.Message{
		Subject: d.Subject, HTML: h.String(), Text: t.String(), From: v.From, ReplyTo: v.ReplyTo,
		Headers: map[string]string{
			"List-Unsubscribe":      "<" + unsubscribeURL + ">",
			"List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
		},
	}, nil
}

// view is what the templates read: every line already worded, so the HTML and the
// text say the same.
type view struct {
	Subject, Range string
	Label          string // "YOUR WEEK · DEC 7 – 13", the card's first line
	Quiet          bool
	Personal       bool
	Headline       string  // "You closed 23 tasks." or "Quiet week."
	Change         *change // nil when last week had nothing
	Line           string  // "🔥 6 days in a row · best streak 9 · Wednesday was your big day"; quiet: the kind line
	Days           []day   // the calendar, Monday to Sunday; none in a quiet week
	TopLists       []topList
	Next           next // next week's line; in a quiet week, only when something is planned
	AppURL, Unsub  string
	C              palette
}

// change is the week's rise or fall: "▲ 35%" in the headline, " vs last week" after it in the text.
type change struct{ Text, Color string }

// day is one column of the calendar: "MON" over "7", its done tasks' pills, "+3 more" for the
// rest (More), and the text part's line "Mon 7 — Standup, Gym, +3 more".
type day struct {
	Weekday, Num, Text string
	Busiest            bool
	Pills              []pill
	More               int
}

// pill is a done task: its title in the hue's ink on the hue's tint, struck through in the
// ink at a third (Strike, an 8-digit hex). Title is the desktop columns' word-capped text,
// Phone the phone rows' (the media query shows one of the two).
type pill struct{ Title, Phone, Ink, Tint, Strike string }

type topList struct {
	Name, Color string
	Count       int
}

// next is a line with its count in bold in the HTML: Lead + Count + Rest.
type next struct{ Lead, Count, Rest string }

func (n next) String() string { return n.Lead + n.Count + n.Rest }

type palette struct {
	Text, Muted, Faint, Rest, Page, Card, Busy, Neutral, Button, OnButton, ButtonEdge, Heading string
}

func newView(s Stats, v Voice, week time.Time, appURL, unsub string) view {
	d := view{
		Subject: Subject(week), Range: weekRange(week), Label: strings.ToUpper("Your week · " + weekRange(week)),
		Quiet: s.Quiet, Personal: v.Personal, AppURL: appURL, Unsub: unsub,
		C: palette{
			Text: inkText, Muted: inkMuted, Faint: inkFaint, Rest: inkRest, Page: inkPage, Card: inkCard, Busy: inkBusy,
			Neutral: tintOf("neutral"), Button: inkButton, OnButton: inkOnBtn, ButtonEdge: inkBtnEdge, Heading: inkButton,
		},
	}
	if s.Quiet {
		d.Headline = "Quiet week."
		d.Line = "Want to plan the next one in two minutes?"
		if s.NextPlanned > 0 {
			d.Next = next{"", tasks(s.NextPlanned), " " + plural(s.NextPlanned, "is", "are") + " already planned for it."}
		}
		return d
	}
	d.Headline = "You closed " + tasks(s.Done) + "."
	if p := s.ChangePct; p != nil {
		switch {
		case *p > 0:
			d.Change = &change{"▲ " + strconv.Itoa(*p) + "%", inkUp}
		case *p < 0:
			d.Change = &change{"▼ " + strconv.Itoa(-*p) + "%", hueHex["orange"]}
		default:
			d.Change = &change{"±0%", inkMuted}
		}
	}
	var parts []string
	if s.Streak >= 2 {
		parts = append(parts, "🔥 "+strconv.Itoa(s.Streak)+" days in a row")
		if s.BestStreak > s.Streak {
			parts = append(parts, "best streak "+strconv.Itoa(s.BestStreak))
		} else {
			parts = append(parts, "your best yet")
		}
	}
	if b := s.Busiest; b != nil {
		parts = append(parts, b.Date.Weekday().String()+" was your big day")
	}
	d.Line = strings.Join(parts, " · ")
	d.Days = days(s.Days, s.Busiest)
	for _, l := range s.TopLists {
		d.TopLists = append(d.TopLists, topList{l.Name, hexOf(l.Color), l.Count})
	}
	const easy = " Two minutes now and Monday starts easy."
	switch {
	case s.NextPlanned == 0:
		d.Next = next{Lead: "Next week is empty so far." + easy}
	case s.NextPlanned == 1 && s.NextBusiest != nil:
		d.Next = next{"Next week: ", "1 task", " planned so far, on " + s.NextBusiest.Date.Weekday().String() + "." + easy}
	default:
		d.Next = next{"Next week: ", tasks(s.NextPlanned), " planned so far." + easy}
	}
	return d
}

// days lays the week out as the calendar's columns: each day's done tasks as pills in their
// lists' colours, the busiest day marked.
func days(ds [7]DayStat, busiest *DayStat) []day {
	out := make([]day, len(ds))
	for i, d := range ds {
		c := day{
			Weekday: strings.ToUpper(d.Date.Format("Mon")), Num: strconv.Itoa(d.Date.Day()),
			Busiest: busiest != nil && d.Date.Equal(busiest.Date),
		}
		titles := make([]string, 0, len(d.Tasks)+1)
		for _, t := range d.Tasks {
			ink := hexOf(t.Color)
			c.Pills = append(c.Pills, pill{Title: t.Title, Phone: t.Phone, Ink: ink, Tint: tintOf(t.Color), Strike: ink + "55"})
			titles = append(titles, t.Phone)
		}
		if c.More = d.More; c.More > 0 {
			titles = append(titles, "+"+strconv.Itoa(c.More)+" more")
		}
		text := "rest"
		if len(titles) > 0 {
			text = strings.Join(titles, ", ")
		}
		c.Text = d.Date.Format("Mon 2") + " — " + text
		out[i] = c
	}
	return out
}

func tasks(n int) string { return strconv.Itoa(n) + " " + plural(n, "task", "tasks") }

func plural(n int, one, many string) string {
	if n == 1 {
		return one
	}
	return many
}
