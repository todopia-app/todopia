package weekly

import (
	"flag"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
	"time"
)

var update = flag.Bool("update", false, "rewrite the golden files in testdata/")

const (
	testApp   = "https://todopia.app/app"
	testUnsub = "https://todopia.app/api/mail/weekly/unsubscribe?t=tok"
)

var (
	personal = Voice{Personal: true, From: "Dima from todopia <dima@todopia.example>", ReplyTo: "hello@todopia.example"}
	selfHost = Voice{From: "todopia <todopia@selfhost.example>"}
)

// golden compares got with testdata/<name>.golden; -update rewrites it.
func golden(t *testing.T, name, got string) {
	t.Helper()
	path := filepath.Join("testdata", name+".golden")
	if *update {
		if err := os.MkdirAll("testdata", 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(got), 0o644); err != nil {
			t.Fatal(err)
		}
		return
	}
	want, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("%v (run go test -run %s -update)", err, t.Name())
	}
	if got != string(want) {
		t.Errorf("%s differs from the golden file (go test -run %s -update to accept):\n%s", name, t.Name(), got)
	}
}

func render(t *testing.T, s Stats, v Voice, week time.Time) (html, text string) {
	t.Helper()
	m, err := Render(s, v, week, testApp, testUnsub)
	if err != nil {
		t.Fatal(err)
	}
	if m.To != "" || m.IdempotencyKey != "" {
		t.Errorf("To %q, IdempotencyKey %q: both are the loop's", m.To, m.IdempotencyKey)
	}
	if m.From != v.From || m.ReplyTo != v.ReplyTo {
		t.Errorf("From %q Reply-To %q, want %q %q", m.From, m.ReplyTo, v.From, v.ReplyTo)
	}
	if m.Headers["List-Unsubscribe"] != "<"+testUnsub+">" || m.Headers["List-Unsubscribe-Post"] != "List-Unsubscribe=One-Click" {
		t.Errorf("headers %v", m.Headers)
	}
	if m.Subject != "Your week in todopia · Dec 7 – 13" {
		t.Errorf("subject %q", m.Subject)
	}
	for _, part := range []string{m.HTML, m.Text} {
		if !strings.Contains(part, "Weekly report") || !strings.Contains(part, `⌘K “Weekly report e-mail”`) {
			t.Errorf("no footer with the command's title:\n%s", part)
		}
	}
	if !strings.Contains(m.HTML, `href="https://todopia.app/app?utm_source=email&amp;utm_medium=weekly&amp;utm_campaign=weekly"`) ||
		!strings.Contains(m.Text, "https://todopia.app/app?utm_source=email&utm_medium=weekly&utm_campaign=weekly\n") {
		t.Errorf("the button does not link to the app with the weekly UTM")
	}
	if !strings.Contains(m.HTML, `href="`+testUnsub+`"`) || !strings.Contains(m.Text, "turn it off: "+testUnsub) {
		t.Errorf("no turn-off link")
	}
	return m.HTML, m.Text
}

func TestRenderFull(t *testing.T) {
	s, week := Sample(false)
	html, text := render(t, s, personal, week)
	golden(t, "full.html", html)
	golden(t, "full.txt", text)
	for _, want := range []string{"23 tasks done", "▲ 35%", "6-day streak", "best: 9", "Busiest: Wednesday, 7 tasks",
		"Work", "Health", "Home", "Next week: 8 tasks planned, Monday is the busiest (3).", "— Dima", "P.S."} {
		if !strings.Contains(html, want) || !strings.Contains(text, want) {
			t.Errorf("full lacks %q", want)
		}
	}
	// Done tasks keep their list colour: the bars and the top lists' dots are drawn in the hues' hex.
	for _, hue := range []string{"blue", "green", "orange"} {
		if !strings.Contains(html, hueHex[hue]) {
			t.Errorf("html lacks %s (%s)", hue, hueHex[hue])
		}
	}
}

func TestRenderQuiet(t *testing.T) {
	s, week := Sample(true)
	html, text := render(t, s, personal, week)
	golden(t, "quiet.html", html)
	golden(t, "quiet.txt", text)
	for _, part := range []string{html, text} {
		for _, want := range []string{"Quiet week. Want to plan the next one in two minutes?", "3 tasks are already planned for it.", "— Dima"} {
			if !strings.Contains(part, want) {
				t.Errorf("quiet lacks %q", want)
			}
		}
		// Kind, no zeros: no stats block at all.
		for _, not := range []string{"0 tasks", "tasks done", "streak", "Busiest", "Top lists", "vs last week", "Mon"} {
			if strings.Contains(part, not) {
				t.Errorf("quiet has %q", not)
			}
		}
	}

	s.NextPlanned, s.NextBusiest = 0, nil
	_, text = render(t, s, personal, week)
	if strings.Contains(text, "planned") {
		t.Errorf("quiet with nothing planned mentions it:\n%s", text)
	}
}

func TestRenderSelfHost(t *testing.T) {
	s, week := Sample(false)
	html, text := render(t, s, selfHost, week)
	golden(t, "selfhost.html", html)
	golden(t, "selfhost.txt", text)
}

func TestRenderSelfHostHasNoPersonalLines(t *testing.T) {
	for _, quiet := range []bool{false, true} {
		s, week := Sample(quiet)
		html, text := render(t, s, selfHost, week)
		for _, part := range []string{html, text} {
			low := strings.ToLower(part)
			for _, not := range []string{"dima", "reply", "p.s."} {
				if strings.Contains(low, not) {
					t.Errorf("self-host (quiet %v) has %q", quiet, not)
				}
			}
		}
		if !strings.Contains(text, "\ntodopia\n") {
			t.Errorf("self-host (quiet %v) is not signed todopia:\n%s", quiet, text)
		}
	}
}

func TestRenderSize(t *testing.T) {
	s, week := Sample(false)
	long := strings.Repeat(`List <&> "name" `, 6)
	colors := []string{"blue", "green", "orange"}
	s.TopLists = nil
	for i, c := range colors {
		s.TopLists = append(s.TopLists, ListCount{Name: long + c, Color: c, Count: 70 - i})
	}
	s.Done = 0
	for i := range s.Days {
		s.Days[i].ByColor = nil
		for j, c := range colors {
			s.Days[i].ByColor = append(s.Days[i].ByColor, ColorCount{c, 9 - j})
		}
		s.Days[i].Count = 9 + 8 + 7
		s.Done += s.Days[i].Count
	}
	m, err := Render(s, personal, week, testApp, testUnsub)
	if err != nil {
		t.Fatal(err)
	}
	if n := len(m.HTML); n >= 100*1024 {
		t.Errorf("html is %d bytes, Gmail clips at 102 KB", n)
	}
	if strings.Contains(m.HTML, "<&>") {
		t.Errorf("a list name is not escaped")
	}
}

func TestRenderLines(t *testing.T) {
	base, week := Sample(false)
	text := func(mod func(*Stats)) string {
		s := base
		s.Days = base.Days
		mod(&s)
		m, err := Render(s, personal, week, testApp, testUnsub)
		if err != nil {
			t.Fatal(err)
		}
		return m.Text
	}
	pct := func(v int) *int { return &v }
	cases := []struct {
		name      string
		mod       func(*Stats)
		want, not []string
	}{
		{"no last week", func(s *Stats) { s.ChangePct = nil }, nil, []string{"vs last week"}},
		{"fewer", func(s *Stats) { s.ChangePct = pct(-50) }, []string{"▼ 50% vs last week"}, []string{"▲"}},
		{"the same", func(s *Stats) { s.ChangePct = pct(0) }, []string{"same as last week"}, []string{"▲", "▼"}},
		{"one task", func(s *Stats) {
			s.Done = 1
			b := DayStat{Date: s.Days[2].Date, Count: 1}
			s.Busiest = &b
		}, []string{"1 task done", "Busiest: Wednesday, 1 task\n"}, []string{"1 tasks"}},
		{"a one-day streak", func(s *Stats) { s.Streak = 1 }, nil, []string{"streak"}},
		{"the best streak", func(s *Stats) { s.BestStreak = s.Streak }, []string{"6-day streak · your best yet"}, []string{"best: "}},
		{"nothing planned", func(s *Stats) { s.NextPlanned, s.NextBusiest = 0, nil }, []string{"Next week is empty so far."}, []string{"planned"}},
		{"one planned", func(s *Stats) {
			s.NextPlanned = 1
			d := DayStat{Date: s.Days[0].Date.AddDate(0, 0, 9), Count: 1}
			s.NextBusiest = &d
		}, []string{"Next week: 1 task planned, on Wednesday."}, []string{"busiest"}},
	}
	for _, c := range cases {
		got := text(c.mod)
		for _, w := range c.want {
			if !strings.Contains(got, w) {
				t.Errorf("%s: lacks %q:\n%s", c.name, w, got)
			}
		}
		for _, n := range c.not {
			if strings.Contains(got, n) {
				t.Errorf("%s: has %q:\n%s", c.name, n, got)
			}
		}
	}
}

func TestRenderNeedsLinks(t *testing.T) {
	s, week := Sample(false)
	if _, err := Render(s, personal, week, testApp, ""); err == nil {
		t.Error("no unsubscribe link: no error")
	}
	if _, err := Render(s, personal, week, "", testUnsub); err == nil {
		t.Error("no app link: no error")
	}
}

func TestHueHexCoversHues(t *testing.T) {
	src, err := os.ReadFile(filepath.Join("..", "..", "..", "..", "web", "src", "lib", "model", "list.ts"))
	if err != nil {
		t.Fatal(err)
	}
	line := regexp.MustCompile(`export const HUES = \[([^\]]*)\]`).FindSubmatch(src)
	if line == nil {
		t.Fatal("no HUES line in list.ts")
	}
	hues := regexp.MustCompile(`"([a-z]+)"`).FindAllSubmatch(line[1], -1)
	if len(hues) == 0 || len(hues) != len(hueHex) {
		t.Errorf("list.ts has %d hues, hueHex %d", len(hues), len(hueHex))
	}
	hex := regexp.MustCompile(`^#[0-9a-f]{6}$`)
	for _, h := range hues {
		if v, ok := hueHex[string(h[1])]; !ok || !hex.MatchString(v) {
			t.Errorf("hue %s: %q", h[1], v)
		}
	}
	if hexOf("") != hueHex["neutral"] || hexOf("teal") != hueHex["neutral"] || hexOf("blue") != hueHex["blue"] {
		t.Error("an unknown or empty colour is not neutral")
	}
}

func TestSubjectAcrossMonths(t *testing.T) {
	berlin, err := time.LoadLocation("Europe/Berlin")
	if err != nil {
		t.Fatal(err)
	}
	for _, c := range []struct {
		week time.Time
		want string
	}{
		{time.Date(2026, 12, 7, 0, 0, 0, 0, berlin), "Your week in todopia · Dec 7 – 13"},
		{time.Date(2026, 11, 30, 0, 0, 0, 0, berlin), "Your week in todopia · Nov 30 – Dec 6"},
		{time.Date(2026, 12, 28, 0, 0, 0, 0, berlin), "Your week in todopia · Dec 28 – Jan 3"},
		{time.Date(2027, 3, 22, 0, 0, 0, 0, berlin), "Your week in todopia · Mar 22 – 28"}, // a DST week
	} {
		if got := Subject(c.week); got != c.want {
			t.Errorf("Subject(%s) = %q, want %q", c.week.Format(time.DateOnly), got, c.want)
		}
	}
}
