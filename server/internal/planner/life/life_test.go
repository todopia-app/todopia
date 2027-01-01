package life_test

import (
	"encoding/json"
	"slices"
	"strings"
	"testing"

	"github.com/google/uuid"

	"todopia/server/internal/planner/life"
	"todopia/server/internal/platform/rates"
)

func raw(s string) json.RawMessage { return json.RawMessage(s) }

// A record keeps what nobody here knows; one that says the same in another order is no change.
func TestRecordsKeepUnknownFields(t *testing.T) {
	r := stored{life.Board: {"a": raw(`{"words":"x","later":{"n":1.50,"s":"<b>"},"_o":1}`)}}.records()
	o := r.Get(life.Board, "a").Clone()
	o.Set("words", "x")
	r.Put(life.Board, "a", o)
	if ch := r.Changes(); len(ch) != 0 {
		t.Fatalf("the same words are a change: %+v", ch)
	}
	o.Set("words", "y & z")
	r.Put(life.Board, "a", o)
	if ch := r.Changes(); len(ch) != 1 || ch[0].Data != `{"_o":1,"later":{"n":1.50,"s":"<b>"},"words":"y & z"}` || ch[0].Row == nil {
		t.Fatalf("changed: %+v", ch)
	}
}

// The row the server took last counts; of one moment the larger id. Removed, every row goes; made and removed, none.
func TestRecordsOfOneName(t *testing.T) {
	small, large := uuid.MustParse("01938c3e-0000-7000-8000-000000000001"), uuid.MustParse("01938c3e-0000-7000-8000-000000000002")
	r := life.NewRecords([]life.Row{{ID: large, Collection: life.Board, Key: "a", Data: `{"n":2}`}, {ID: small, Collection: life.Board, Key: "a", Data: `{"n":1}`}})
	if n := r.Get(life.Board, "a").Number("n", 0); n != 2 {
		t.Fatalf("row %v counts", n)
	}
	r.Remove(life.Board, "a")
	r.Put(life.Board, "b", life.Object{})
	r.Remove(life.Board, "b")
	if ch := r.Changes(); len(ch) != 1 || len(ch[0].Gone) != 2 {
		t.Fatalf("changes: %+v", ch)
	}
}

func TestWithPast(t *testing.T) {
	week := func(s string) (w [6]bool) {
		for i, c := range s {
			w[i] = c == '1'
		}
		return w
	}
	for _, c := range []struct {
		name       string
		week       string
		val        float64
		streak     float64
		ago        int
		done       bool
		wantStreak float64
	}{
		{"yesterday joins today", "000000", 1, 1, 1, true, 2},
		{"a gap closed", "001101", 0, 1, 2, true, 4},
		{"a gap made", "111111", 1, 40, 3, false, 3},
		{"behind a full week the old count stands", "111111", 1, 40, 6, true, 40},
		{"a week closed counts itself", "111110", 1, 1, 1, true, 7},
		{"yesterday taken back", "000011", 0, 2, 1, false, 0},
	} {
		h := life.Habit{Goal: 1, Val: c.val, Streak: c.streak, Week: week(c.week)}.WithPast(c.ago, c.done)
		if h.Streak != c.wantStreak || h.Week[6-c.ago] != c.done {
			t.Errorf("%s: streak %v, want %v; week %v", c.name, h.Streak, c.wantStreak, h.Week)
		}
	}
}

// A streak is settled when a habit comes or goes, and after five days; not for every tick.
func TestSettle(t *testing.T) {
	habits := map[string]json.RawMessage{"h": raw(`{"goal":1,"val":0,"week":[1,1,1,1,1,1],"_d":"2027-01-10"}`)}
	progress := func(r *life.Records) string {
		var out []string
		for _, ch := range r.Changes() {
			out = append(out, ch.Collection+"/"+ch.Key+" "+ch.Data)
		}
		return strings.Join(out, "\n")
	}
	for _, c := range []struct {
		name, settled string
		changed       bool
		want          string
	}{
		{"begun yesterday, a tick", "2027-01-09", false, ""},
		{"begun yesterday, a habit added", "2027-01-09", true, `doc/progress {"day":"2027-01-10","freezes":0,"streak":4}` + "\n" + `heat/2027-01-09 {"v":1}`},
		{"six days old, a tick", "2027-01-04", false, `doc/progress {"day":"2027-01-08","freezes":1,"streak":7}` + "\n" + `heat/2027-01-04 {"v":1}` + "\n" +
			`heat/2027-01-05 {"v":1}` + "\n" + `heat/2027-01-06 {"v":1}` + "\n" + `heat/2027-01-07 {"v":1}`},
	} {
		r := stored{life.Habits: habits, life.Doc: {"progress": raw(`{"day":"` + c.settled + `","streak":3,"freezes":0}`)}}.records()
		life.NewGarden(r, "2027-01-10").Settle(c.changed)
		if got := progress(r); got != c.want {
			t.Errorf("%s:\n%s\nwant\n%s", c.name, got, c.want)
		}
	}
	r := stored{life.Habits: habits}.records()
	life.NewGarden(r, "2027-01-10").Settle(false)
	if got := progress(r); got != `doc/progress {"day":"2027-01-10","freezes":1,"streak":0}` {
		t.Errorf("never begun: %s", got)
	}
}

func TestBooksMove(t *testing.T) {
	r := stored{life.Books: {
		"a": raw(`{"title":"A","shelf":"now","page":10,"pages":100,"_o":1}`),
		"b": raw(`{"title":"B","shelf":"done","page":50,"pages":50,"done":"2026-05-01","_o":2}`),
	}}.records()
	book := func(key string) life.Book {
		for _, b := range life.ReadBooks(r) {
			if b.Key == key {
				return b
			}
		}
		t.Fatalf("no book %s", key)
		return life.Book{}
	}
	life.TurnPage(r, book("a"), 100, "2027-01-01", 5)
	if b := book("a"); b.Shelf != life.Finished || b.Done != "2027-01-01" || b.Page != 100 {
		t.Errorf("the last page: %+v", b)
	}
	if list := life.ReadBooks(r); list[0].Key != "a" {
		t.Errorf("not first on its shelf: %+v", list)
	}
	life.TurnPage(r, book("b"), 7, "2027-01-01", 5)
	if b := book("b"); b.Shelf != life.Reading || b.Done != "" || b.Page != 7 {
		t.Errorf("opened again: %+v", b)
	}
	life.PutOnShelf(r, book("a"), life.Want, "2027-01-01", 5)
	if b := book("a"); b.Shelf != life.Want || b.Page != 0 || b.Done != "" {
		t.Errorf("for another time: %+v", b)
	}
	life.AddBooks(r, []life.Book{{Key: "c", Title: "C", Shelf: life.Want, Pages: 10}, {Key: "d", Title: "D", Shelf: life.Finished, Pages: 20}}, 5)
	if list := life.ReadBooks(r); list[0].Key != "c" || list[1].Key != "d" || list[1].Page != 20 {
		t.Errorf("new ones first, in their order: %+v", list)
	}
}

// A limit is kept with the month it began in, as domain/limits.ts withLimit writes it (limits.test.ts has the same cases).
func TestLimitsKeepTheirMonths(t *testing.T) {
	type set struct {
		month string
		limit float64
	}
	for _, c := range []struct {
		name, record string // "" = none yet
		sets         []set
		want         string
	}{
		{"the first one", "", []set{{"2027-01", 300}}, `{"2027-01":300}`},
		{"mended in its month", "", []set{{"2027-01", 3000}, {"2027-01", 300}}, `{"2027-01":300}`},
		{"one from before months were kept", `{"name":"Food","max":200}`, []set{{"2027-01", 300}}, `{"2026-12":200,"2027-01":300}`},
		{"one an older client changed", `{"name":"Food","max":250,"since":{"2026-06":200}}`, []set{{"2027-01", 300}}, `{"2026-06":200,"2026-12":250,"2027-01":300}`},
		{"taken away and set again", "", []set{{"2026-11", 300}, {"2026-12", 0}, {"2027-02", 100}}, `{"2026-11":300,"2026-12":0,"2027-02":100}`},
		{"taken away in its month", "", []set{{"2027-01", 300}, {"2027-01", 0}}, `{}`},
		{"the same again", `{"name":"Food","max":200}`, []set{{"2027-01", 200}}, ``},
	} {
		t.Run(c.name, func(t *testing.T) {
			var rows []life.Row
			if c.record != "" {
				rows = append(rows, life.Row{ID: uuid.New(), Collection: life.Budgets, Key: "food", Data: c.record})
			}
			r := life.NewRecords(rows)
			for _, s := range c.sets {
				life.PutLimit(r, "food", s.limit, s.month)
			}
			if got := string(r.Get(life.Budgets, "food")["since"]); got != c.want {
				t.Errorf("since %s, want %s", got, c.want)
			}
		})
	}
}

func TestTitleTellsNoWordsOfTheJournal(t *testing.T) {
	if got := life.Title(life.Journal, "2027-01-01", `{"text":"secret","good":["secret"]}`); got != "2027-01-01" {
		t.Errorf("a page is called %q", got)
	}
	if got := life.Title(life.Accounts, "a", `{"name":"","kind":"cash"}`); got != "cash" {
		t.Errorf("an account without a name is called %q", got)
	}
}

// A currency is known everywhere or nowhere.
func TestCurrenciesAreThoseWithRates(t *testing.T) {
	if !slices.Equal(life.Currencies, rates.Currencies) {
		t.Errorf("planner/life %v, platform/rates %v", life.Currencies, rates.Currencies)
	}
}
