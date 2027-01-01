package life_test

import (
	"cmp"
	"encoding/json"
	"os"
	"reflect"
	"slices"
	"testing"

	"github.com/google/uuid"

	"todopia/server/internal/planner/life"
)

// The cases of proto/testdata/life hold this port to the web's own functions, whose results they are
// (web/src/lib/life/domain/corpus.test.ts runs the same files).

func corpus[T any](t *testing.T, name string) []T {
	t.Helper()
	b, err := os.ReadFile("../../../../proto/testdata/life/" + name + ".json")
	if err != nil {
		t.Fatal(err)
	}
	var cases []T
	if err := json.Unmarshal(b, &cases); err != nil {
		t.Fatal(err)
	}
	if len(cases) == 0 {
		t.Fatalf("%s: no cases", name)
	}
	return cases
}

// stored is a case's records by collection and key.
type stored map[string]map[string]json.RawMessage

func (s stored) records() *life.Records {
	var rows []life.Row
	for collection, items := range s {
		for key, data := range items {
			rows = append(rows, life.Row{ID: uuid.New(), Collection: collection, Key: key, Data: string(data)})
		}
	}
	return life.NewRecords(rows)
}

type pile struct {
	Sum       *float64 `json:"sum"`
	Uncounted []string `json:"uncounted"`
}

type moneyWant struct {
	Accounts []accountWant `json:"accounts"`
	// The sums are of the open accounts: everything, what can be spent of it, what is set aside.
	All    pile `json:"all"`
	OnHand pile `json:"on_hand"`
	Aside  pile `json:"aside"`
	// Unwritten are the spends the checks found, in the accounts' order.
	Unwritten []spendWant `json:"unwritten"`
}

type accountWant struct {
	ID      string     `json:"id"`
	Balance *float64   `json:"balance"`
	Checked *string    `json:"checked"`
	Lines   []lineWant `json:"lines"`
}

type lineWant struct {
	ID     string  `json:"id"`
	Kind   string  `json:"kind"`
	Date   string  `json:"date"`
	Amount float64 `json:"amount"`
}

type spendWant struct {
	Date string  `json:"date"`
	Amt  float64 `json:"amt"`
}

func moneyOf(s stored, today string, market map[string]float64) moneyWant {
	m := life.ReadMoney(s.records(), market)
	now := m.Now(today)
	got := moneyWant{Accounts: []accountWant{}, Unwritten: []spendWant{}}
	var open, hand, aside []life.AccountNow
	for _, a := range now {
		w := accountWant{ID: a.Key, Lines: []lineWant{}}
		if a.Checked != "" {
			w.Balance, w.Checked = &a.Balance, &a.Checked
		}
		for _, l := range a.Lines {
			w.Lines = append(w.Lines, lineWant{l.Key, l.Kind, l.Date, l.Amount})
		}
		got.Accounts = append(got.Accounts, w)
		if !a.Open() {
			continue
		}
		open = append(open, a)
		if a.Aside {
			aside = append(aside, a)
		} else {
			hand = append(hand, a)
		}
	}
	for _, p := range []struct {
		from []life.AccountNow
		to   *pile
	}{{open, &got.All}, {hand, &got.OnHand}, {aside, &got.Aside}} {
		sum, uncounted, ok := m.Pile(p.from)
		if ok {
			p.to.Sum = &sum
		}
		p.to.Uncounted = []string{}
		for _, a := range uncounted {
			p.to.Uncounted = append(p.to.Uncounted, a.Key)
		}
	}
	for _, s := range m.NotWritten(now) {
		got.Unwritten = append(got.Unwritten, spendWant{s.Date, s.Amount})
	}
	return got
}

func TestMoneyCorpus(t *testing.T) {
	for _, c := range corpus[struct {
		Name    string             `json:"name"`
		Today   string             `json:"today"`
		Market  map[string]float64 `json:"market"`
		Records stored             `json:"records"`
		Want    moneyWant          `json:"want"`
	}](t, "money") {
		t.Run(c.Name, func(t *testing.T) { same(t, moneyOf(c.Records, c.Today, c.Market), c.Want) })
	}
}

type monthWant struct {
	Total      float64            `json:"total"`
	Limit      float64            `json:"limit"`
	Left       float64            `json:"left"`
	PerDay     float64            `json:"per_day"`
	ByCategory map[string]float64 `json:"by_category"`
}

func TestMonthsCorpus(t *testing.T) {
	for _, c := range corpus[struct {
		Name    string    `json:"name"`
		Today   string    `json:"today"`
		Month   string    `json:"month"`
		Records stored    `json:"records"`
		Want    monthWant `json:"want"`
	}](t, "months") {
		t.Run(c.Name, func(t *testing.T) {
			m := life.ReadMoney(c.Records.records(), nil)
			spends := slices.DeleteFunc(m.Spends, func(s life.Spend) bool { return s.Date[:7] != c.Month })
			got := monthWant{Total: life.Total(spends), Limit: m.Limit(c.Month, c.Today[:7]), ByCategory: life.ByCategory(spends)}
			got.Left = life.Cents(got.Limit - got.Total)
			got.PerDay = life.PerDay(got.Left, c.Month, c.Today)
			for k, v := range got.ByCategory {
				if v == 0 {
					delete(got.ByCategory, k)
				}
			}
			same(t, got, c.Want)
		})
	}
}

type dayWant struct {
	Day     string       `json:"day"`
	Habits  []habitWant  `json:"habits"`
	Streak  int          `json:"streak"`
	DaysOff int          `json:"days_off"`
	Nights  []*[]float64 `json:"nights"`
}

type habitWant struct {
	ID     string  `json:"id"`
	Val    float64 `json:"val"`
	Goal   float64 `json:"goal"`
	Streak float64 `json:"streak"`
	Week   []int   `json:"week"`
}

func TestDaysCorpus(t *testing.T) {
	for _, c := range corpus[struct {
		Name    string `json:"name"`
		Today   string `json:"today"`
		Records stored `json:"records"`
		Then    *struct {
			ID        string   `json:"id"`
			Val, Goal *float64 // what changes today
		} `json:"then"`
		Want dayWant `json:"want"`
	}](t, "days") {
		t.Run(c.Name, func(t *testing.T) {
			r := c.Records.records()
			g := life.NewGarden(r, c.Today)
			got := dayWant{Day: g.Today, Habits: []habitWant{}, Streak: g.Streak, DaysOff: g.DaysOff}
			for _, h := range g.Habits {
				if c.Then != nil && c.Then.ID == h.Key {
					h = h.With(*cmp.Or(c.Then.Val, &h.Val), *cmp.Or(c.Then.Goal, &h.Goal))
				}
				w := habitWant{ID: h.Key, Val: h.Val, Goal: h.Goal, Streak: h.Streak}
				for _, done := range h.Week {
					w.Week = append(w.Week, map[bool]int{true: 1}[done])
				}
				got.Habits = append(got.Habits, w)
			}
			for _, n := range life.Nights(r, g.Today) {
				if n == nil {
					got.Nights = append(got.Nights, nil)
				} else {
					got.Nights = append(got.Nights, &[]float64{n.Bed, n.Wake})
				}
			}
			same(t, got, c.Want)
		})
	}
}

func TestOrderCorpus(t *testing.T) {
	for _, c := range corpus[struct {
		Name  string     `json:"name"`
		Known []*float64 `json:"known"`
		Want  []float64  `json:"want"`
	}](t, "order") {
		t.Run(c.Name, func(t *testing.T) {
			s, keys := stored{life.Board: {}}, []string{}
			for n, v := range c.Known {
				key := string(rune('a' + n))
				keys = append(keys, key)
				s[life.Board][key] = json.RawMessage(`{}`)
				if v != nil {
					b, _ := json.Marshal(map[string]float64{"_o": *v})
					s[life.Board][key] = b
				}
			}
			r := s.records()
			r.Arrange(life.Board, keys)
			got := []float64{}
			for _, key := range keys {
				got = append(got, r.Get(life.Board, key).Number("_o", -99))
			}
			same(t, got, c.Want)
		})
	}
}

// same compares two values as the JSON they are.
func same(t *testing.T, got, want any) {
	t.Helper()
	g, _ := json.Marshal(got)
	w, _ := json.Marshal(want)
	var x, y any
	_, _ = json.Unmarshal(g, &x), json.Unmarshal(w, &y)
	if !reflect.DeepEqual(x, y) {
		t.Errorf("got  %s\nwant %s", g, w)
	}
}
