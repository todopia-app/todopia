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

// Bar geometry of the HTML chart, in px: the tallest day's bar, the least a
// colour's segment gets, and the empty day's line.
const (
	barMax     = 64
	segmentMin = 3
	textBarMax = 12 // the text chart's tallest bar, in blocks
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
	Quiet          bool
	Personal       bool
	Done           string  // "23 tasks done"
	Change         *change // nil when last week had nothing
	Streak         string  // "6-day streak"; empty below two days
	StreakNote     string  // "best: 9" or "your best yet"
	Busiest        string  // "Busiest: Wednesday, 7 tasks"
	Bars           []bar
	TopLists       []topList
	Next           string // next week's line; in a quiet week, only when something is planned
	AppURL, Unsub  string
	C              palette
}

type change struct{ Text, Color string }

type bar struct {
	Label, Count, Text string // "Wed", "7" ("" when none), the text chart's "███ 7"
	Segments           []segment
}

type segment struct {
	Color  string
	Height int
	Top    bool
}

type topList struct {
	Name, Color string
	Count       int
}

type palette struct{ Text, Muted, Line, Button, OnButton, Up, Down string }

func newView(s Stats, v Voice, week time.Time, appURL, unsub string) view {
	d := view{
		Subject: Subject(week), Range: weekRange(week), Quiet: s.Quiet, Personal: v.Personal,
		AppURL: appURL, Unsub: unsub,
		C: palette{inkText, inkMuted, inkLine, inkButton, inkOnBtn, hueHex["green"], hueHex["orange"]},
	}
	if s.Quiet {
		if s.NextPlanned > 0 {
			d.Next = tasks(s.NextPlanned) + " " + plural(s.NextPlanned, "is", "are") + " already planned for it."
		}
		return d
	}
	d.Done = tasks(s.Done) + " done"
	if p := s.ChangePct; p != nil {
		switch {
		case *p > 0:
			d.Change = &change{"▲ " + strconv.Itoa(*p) + "% vs last week", d.C.Up}
		case *p < 0:
			d.Change = &change{"▼ " + strconv.Itoa(-*p) + "% vs last week", d.C.Down}
		default:
			d.Change = &change{"same as last week", d.C.Muted}
		}
	}
	if s.Streak >= 2 {
		d.Streak = strconv.Itoa(s.Streak) + "-day streak"
		d.StreakNote = "best: " + strconv.Itoa(s.BestStreak)
		if s.BestStreak <= s.Streak {
			d.StreakNote = "your best yet"
		}
	}
	if b := s.Busiest; b != nil {
		d.Busiest = "Busiest: " + b.Date.Weekday().String() + ", " + tasks(b.Count)
	}
	d.Bars = bars(s.Days)
	for _, l := range s.TopLists {
		d.TopLists = append(d.TopLists, topList{l.Name, hexOf(l.Color), l.Count})
	}
	switch {
	case s.NextPlanned == 0:
		d.Next = "Next week is empty so far."
	case s.NextPlanned == 1 && s.NextBusiest != nil:
		d.Next = "Next week: 1 task planned, on " + s.NextBusiest.Date.Weekday().String() + "."
	case s.NextBusiest != nil:
		d.Next = "Next week: " + tasks(s.NextPlanned) + " planned, " + s.NextBusiest.Date.Weekday().String() +
			" is the busiest (" + strconv.Itoa(s.NextBusiest.Count) + ")."
	default:
		d.Next = "Next week: " + tasks(s.NextPlanned) + " planned."
	}
	return d
}

// bars draws each day as one bar split in its lists' colours, the largest colour at
// the bottom, scaled to the busiest day.
func bars(days [7]DayStat) []bar {
	most := 0
	for _, d := range days {
		most = max(most, d.Count)
	}
	out := make([]bar, len(days))
	for i, d := range days {
		b := bar{Label: d.Date.Format("Mon"), Text: "–"}
		if d.Count > 0 {
			b.Count = strconv.Itoa(d.Count)
			b.Text = strings.Repeat("█", max(1, (d.Count*textBarMax+most/2)/most)) + " " + b.Count
			for j := len(d.ByColor) - 1; j >= 0; j-- {
				c := d.ByColor[j]
				b.Segments = append(b.Segments, segment{
					Color: hexOf(c.Color), Height: max(segmentMin, (c.Count*barMax+most/2)/most), Top: j == len(d.ByColor)-1,
				})
			}
		}
		out[i] = b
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
