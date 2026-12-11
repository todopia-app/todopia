package weekly

import (
	"flag"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
	"time"
	"unicode/utf8"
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

// doneTask is a done task as Compute makes it: both titles from one.
func doneTask(title, color string) DoneTask {
	return DoneTask{Title: shortTitle(title), Phone: phoneTitle(title), Color: color}
}

func TestRenderFull(t *testing.T) {
	s, week := Sample(false)
	html, text := render(t, s, personal, week)
	golden(t, "full.html", html)
	golden(t, "full.txt", text)
	for _, want := range []string{"You closed 23 tasks.", "▲ 35%", "🔥 6 days in a row · best streak 9 · Wednesday was your big day",
		"Standup", "Laundry", "Market", "Work", "Health", "Home", "8 tasks", " planned so far. Two minutes now and Monday starts easy.",
		"Open next week", "— Dima", "P.S."} {
		if !strings.Contains(html, want) || !strings.Contains(text, want) {
			t.Errorf("full lacks %q", want)
		}
	}
	if !strings.Contains(html, "YOUR WEEK · DEC 7 – 13") || !strings.Contains(html, "Next week: <b>8 tasks</b> planned so far.") {
		t.Errorf("html lacks the label or the bold count")
	}
	// Done tasks keep their list colour: each pill is the hue's ink on its tint, struck through.
	for _, hue := range []string{"blue", "green", "orange"} {
		if !strings.Contains(html, "border-left:3px solid "+hueHex[hue]+";background-color:"+hueTint[hue]+";color:"+hueHex[hue]+";") {
			t.Errorf("html has no %s pill (%s on %s)", hue, hueHex[hue], hueTint[hue])
		}
	}
	if n := strings.Count(html, "text-decoration:line-through"); n != 22 {
		t.Errorf("struck pills = %d, want 22 (23 done, Wednesday shows 6 of 7)", n)
	}
	// Wednesday, the busiest, is the one highlighted column; Sunday rests.
	if n := strings.Count(html, "background-color:"+inkBusy); n != 1 {
		t.Errorf("highlighted columns = %d, want 1", n)
	}
	for _, want := range []string{">+1 more</div>", "rest 🌙", "table-layout:fixed"} {
		if !strings.Contains(html, want) {
			t.Errorf("html lacks %q", want)
		}
	}
	for _, want := range []string{
		"\nMon 7 — Standup, Write spec, Review PR, Gym\n",
		"\nWed 9 — Ship v1.2, Team sync, Inbox zero, Yoga, Meal prep, Laundry, +1 more\n",
		"\nSun 13 — rest\n",
		"\nYou closed 23 tasks. ▲ 35% vs last week\n",
	} {
		if !strings.Contains(text, want) {
			t.Errorf("text lacks %q", want)
		}
	}
	// The button is a filled cell with a mid-grey edge, so it keeps its shape when a dark mode darkens
	// the page around the near-black fill; its label stays light on the fill.
	if !strings.Contains(html, `<td bgcolor="`+inkButton+`" style="border-radius:12px;border:2px solid `+inkBtnEdge+`;background-color:`+inkButton+`;">`) ||
		!strings.Contains(html, "background-color:"+inkButton+";color:"+inkOnBtn+";font-weight:600;text-decoration:none;\">Open next week →</a>") {
		t.Errorf("the button is not a filled cell with an edge and a light label")
	}
	// Email safety: inline styles, nothing fetched; the one <style> only overrides them on a phone.
	for _, not := range []string{"<link", "<img", "<script", "url(", "@import"} {
		if strings.Contains(html, not) {
			t.Errorf("html has %q", not)
		}
	}
}

func TestRenderPhoneLayout(t *testing.T) {
	for _, quiet := range []bool{false, true} {
		s, week := Sample(quiet)
		html, _ := render(t, s, personal, week)
		head, body, ok := strings.Cut(html, "</head>")
		if !ok || strings.Count(html, "<style>") != 1 || !strings.Contains(head, "<style>") {
			t.Fatalf("quiet %v: not one <style> in the head", quiet)
		}
		// Narrow screens stack the week: a row a day, the pills inline; the desktop columns stay inline.
		for _, want := range []string{"@media only screen and (max-width: 480px)", ".wk-day { display: block !important; width: 100% !important;",
			".wk-pill { display: inline-block !important;", ".wk-leg td { display: inline-block !important;"} {
			if !strings.Contains(head, want) {
				t.Errorf("quiet %v: the media query lacks %q", quiet, want)
			}
		}
		if strings.Contains(body, "<style") {
			t.Errorf("quiet %v: a <style> in the body", quiet)
		}
		if quiet {
			continue
		}
		if n := strings.Count(body, `class="wk-day"`); n != 7 {
			t.Errorf("day cells = %d, want 7", n)
		}
		// Never a break inside a word: the pills wrap only between words.
		if strings.Contains(body, "break-word") || strings.Contains(body, "break-all") || strings.Count(body, "word-break:normal;overflow-wrap:normal;") != 23 {
			t.Errorf("pills may break inside a word")
		}
	}
}

func TestRenderNoSplitWords(t *testing.T) {
	s, week := Sample(false)
	s.Days[0].Tasks = []DoneTask{doneTask("Supercalifragilistic appointments", "blue")}
	html, _ := render(t, s, personal, week)
	if !strings.Contains(html, `<span class="wk-t">Supercal… appoint…</span>`) {
		t.Errorf("the long words are not cut to %d runes in the desktop span:\n%s", wordMax, html)
	}
}

// On a phone the stacked rows show a title whole up to phoneMax runes, cut only at its end; the desktop
// columns keep the word-capped one, and so does a client that strips the <style>. The text part has
// the phone's.
func TestRenderPhoneTitles(t *testing.T) {
	s, week := Sample(false)
	s.Days[0].Tasks = []DoneTask{doneTask("Результаты дня", "blue"), doneTask("Подсчитать деньги за неделю и месяц", "green")}
	html, text := render(t, s, personal, week)
	for _, want := range []string{
		`<span class="wk-t">Результа… дня</span><span class="wk-tp" style="display:none;max-height:0;overflow:hidden;mso-hide:all;">Результаты дня</span>`,
		`<span class="wk-t">Подсчита… деньги…</span><span class="wk-tp" style="display:none;max-height:0;overflow:hidden;mso-hide:all;">Подсчитать деньги за не…</span>`,
	} {
		if !strings.Contains(html, want) {
			t.Errorf("html lacks %q", want)
		}
	}
	head, _, _ := strings.Cut(html, "</head>")
	for _, want := range []string{".wk-t { display: none !important; }", ".wk-tp { display: inline !important;"} {
		if !strings.Contains(head, want) {
			t.Errorf("the media query lacks %q", want)
		}
	}
	if !strings.Contains(text, "Mon 7 — Результаты дня, Подсчитать деньги за не…\n") {
		t.Errorf("the text part lacks the phone's titles:\n%s", text)
	}
}

func TestRenderEscapesTitles(t *testing.T) {
	s, week := Sample(false)
	s.Days[0].Tasks = []DoneTask{doneTask(`<script>alert(1)</script>`, "blue"), doneTask("Tom & Jerry", "pink")}
	html, text := render(t, s, personal, week)
	if strings.Contains(html, "<script>") || strings.Contains(html, "Tom & Jerry") {
		t.Errorf("a title is not escaped:\n%s", html)
	}
	if !strings.Contains(html, "&lt;script&gt;…") || !strings.Contains(html, "Tom &amp; Jerry") {
		t.Errorf("the escaped titles are missing")
	}
	if !strings.Contains(text, "Mon 7 — <script>alert(1)</scrip…, Tom & Jerry\n") {
		t.Errorf("the text part does not carry the titles as they are:\n%s", text)
	}
}

func TestRenderQuiet(t *testing.T) {
	s, week := Sample(true)
	html, text := render(t, s, personal, week)
	golden(t, "quiet.html", html)
	golden(t, "quiet.txt", text)
	for _, part := range []string{html, text} {
		for _, want := range []string{"Quiet week.", "Want to plan the next one in two minutes?", "3 tasks", " are already planned for it.",
			"Open next week", "— Dima"} {
			if !strings.Contains(part, want) {
				t.Errorf("quiet lacks %q", want)
			}
		}
		// Kind, no zeros: no stats block, no calendar, no legend.
		for _, not := range []string{"0 tasks", "You closed", "in a row", "big day", "Top lists", "vs last week", "Mon", "MON",
			"rest", "table-layout"} {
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
	// The worst case: 7 days of 6 pills with 18-character desktop and 24-character phone titles that escape
	// to the most bytes, a "+N more" each, and three long list names.
	s, week := Sample(false)
	long := strings.Repeat(`List <&> "name" `, 6)
	colors := []string{"blue", "green", "orange"}
	s.TopLists = nil
	for i, c := range colors {
		s.TopLists = append(s.TopLists, ListCount{Name: long + c, Color: c, Count: 70 - i})
	}
	title := shortTitle(strings.Repeat(`<&>"'<&>" `, 3)) // words of 9 runes that escape to the most bytes
	if utf8.RuneCountInString(title) != titleMax {
		t.Fatalf("title %q", title)
	}
	phone := phoneTitle(strings.Repeat(`"'&`, 8))
	if utf8.RuneCountInString(phone) != phoneMax {
		t.Fatalf("phone title %q", phone)
	}
	s.Done = 0
	for i := range s.Days {
		s.Days[i].Tasks = nil
		for j := range maxPills {
			s.Days[i].Tasks = append(s.Days[i].Tasks, DoneTask{title, phone, colors[j%len(colors)]})
		}
		s.Days[i].More = 99
		s.Days[i].Count = maxPills + 99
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
		t.Errorf("a list name or a title is not escaped")
	}
	if n := strings.Count(m.HTML, "text-decoration:line-through"); n != 7*maxPills {
		t.Errorf("pills = %d, want %d", n, 7*maxPills)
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
		{"no last week", func(s *Stats) { s.ChangePct = nil }, []string{"You closed 23 tasks.\n"}, []string{"vs last week"}},
		{"fewer", func(s *Stats) { s.ChangePct = pct(-50) }, []string{"You closed 23 tasks. ▼ 50% vs last week"}, []string{"▲"}},
		{"the same", func(s *Stats) { s.ChangePct = pct(0) }, []string{"You closed 23 tasks. ±0% vs last week"}, []string{"▲", "▼"}},
		{"one task", func(s *Stats) {
			s.Done = 1
			b := DayStat{Date: s.Days[2].Date, Count: 1}
			s.Busiest = &b
		}, []string{"You closed 1 task.", "Wednesday was your big day\n"}, []string{"1 tasks"}},
		{"a one-day streak", func(s *Stats) { s.Streak = 1 }, []string{"\nWednesday was your big day\n"}, []string{"in a row", "streak", "🔥"}},
		{"the best streak", func(s *Stats) { s.BestStreak = s.Streak },
			[]string{"🔥 6 days in a row · your best yet · Wednesday was your big day"}, []string{"best streak"}},
		{"no streak, no busiest", func(s *Stats) { s.Streak, s.Busiest = 0, nil },
			[]string{"You closed 23 tasks. ▲ 35% vs last week\n\nMon 7"}, []string{"big day", "in a row"}},
		{"nothing planned", func(s *Stats) { s.NextPlanned, s.NextBusiest = 0, nil },
			[]string{"Next week is empty so far. Two minutes now and Monday starts easy."}, []string{"planned"}},
		{"one planned", func(s *Stats) {
			s.NextPlanned = 1
			d := DayStat{Date: s.Days[0].Date.AddDate(0, 0, 9), Count: 1}
			s.NextBusiest = &d
		}, []string{"Next week: 1 task planned so far, on Wednesday. Two minutes now and Monday starts easy."}, []string{"tasks planned"}},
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
	if len(hues) != len(hueTint) {
		t.Errorf("list.ts has %d hues, hueTint %d", len(hues), len(hueTint))
	}
	hex := regexp.MustCompile(`^#[0-9a-f]{6}$`)
	for _, h := range hues {
		if v, ok := hueHex[string(h[1])]; !ok || !hex.MatchString(v) {
			t.Errorf("hue %s: %q", h[1], v)
		}
		if v, ok := hueTint[string(h[1])]; !ok || !hex.MatchString(v) {
			t.Errorf("hue %s tint: %q", h[1], v)
		}
	}
	if hexOf("") != hueHex["neutral"] || hexOf("teal") != hueHex["neutral"] || hexOf("blue") != hueHex["blue"] {
		t.Error("an unknown or empty colour is not neutral")
	}
	if tintOf("") != hueTint["neutral"] || tintOf("teal") != hueTint["neutral"] || tintOf("blue") != hueTint["blue"] {
		t.Error("an unknown or empty colour's tint is not neutral")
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
