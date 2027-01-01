package tools

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"

	"github.com/modelcontextprotocol/go-sdk/mcp"

	"todopia/server/internal/planner/life"
)

const toolRemoveLifeItems = "remove_life_items"

// RemoveLifeIn is remove_life_items' input.
type RemoveLifeIn struct {
	Habits       []string `json:"habits,omitempty" jsonschema:"Ids or names (get_habits)."`
	Books        []string `json:"books,omitempty" jsonschema:"Ids or titles (get_books)."`
	Pins         []string `json:"pins,omitempty" jsonschema:"Ids (get_life_pages)."`
	Countdown    bool     `json:"countdown,omitempty" jsonschema:"true ends the countdown."`
	MoneyEntries []string `json:"money_entries,omitempty" jsonschema:"Ids of expenses, income, transfers and checks (get_money)."`
	Accounts     []string `json:"accounts,omitempty" jsonschema:"Ids or names (get_money). One that was used is closed: gone from today on, and as it was in the months before."`
	Categories   []string `json:"categories,omitempty" jsonschema:"Categories of expenses, ids or names (get_money). What was spent on one keeps its name."`
	Zone         string   `json:"zone,omitempty" jsonschema:"An IANA time zone (Europe/Berlin) when the person says where they are; theirs when absent."`
	Summary      string   `json:"summary,omitempty" jsonschema:"The change in one line of at most 120 characters, as the person will see it in todopia."`
}

// RemovedOut is a thing that was taken away.
type RemovedOut struct {
	Kind string `json:"kind" jsonschema:"habit, book, pin, countdown, money_entry, account or category."`
	Name string `json:"name,omitempty"`
}

// RemoveLifeOut is remove_life_items' answer.
type RemoveLifeOut struct {
	ActionID string       `json:"action_id,omitempty" jsonschema:"The id of this change, which names it to undo it; absent when nothing changed."`
	Summary  string       `json:"summary"`
	Removed  []RemovedOut `json:"removed"`
	Failed   []Failure    `json:"failed"`
	Undo     string       `json:"undo,omitempty" jsonschema:"Where the person brings it back; tell them."`
}

func addRemoveLifeItems(s *mcp.Server, t *toolset) {
	add(s, t, writeTool(toolRemoveLifeItems, "Remove from the life pages",
		"Takes away habits, books, pins, the countdown, lines of money, accounts or categories of expenses, up to 50 in a call. Ask the person first. There is no "+
			"Trash behind these: they come back by undoing the change, within 30 days. Works while the person lets assistants see Money.", true), t.removeLifeItems)
}

func (t *toolset) removeLifeItems(ctx context.Context, c Caller, in RemoveLifeIn) (RemoveLifeOut, error) {
	var ds []door
	money := len(in.MoneyEntries)+len(in.Accounts)+len(in.Categories) > 0
	if money {
		ds = append(ds, doorMoney)
	}
	lc, err := t.startLife(ctx, c, toolRemoveLifeItems, in.Summary, in.Zone, ds...)
	if err != nil {
		return RemoveLifeOut{}, err
	}
	n := len(in.Habits) + len(in.Books) + len(in.Pins) + len(in.MoneyEntries) + len(in.Accounts) + len(in.Categories)
	switch {
	case n == 0 && !in.Countdown:
		return RemoveLifeOut{}, &refusal{msg: "Say what to take away."}
	case n > maxOrganize:
		return RemoveLifeOut{}, &refusal{msg: fmt.Sprintf("At most %d in one call; this one has %d: send them in parts.", maxOrganize, n)}
	}
	var market map[string]float64
	if len(in.Habits) > 0 {
		lc.collections, lc.names = append(lc.collections, habitCollections...), append(lc.names, habitDocs...)
	}
	if len(in.Books) > 0 {
		lc.collections = append(lc.collections, life.Books)
	}
	if len(in.Pins) > 0 {
		lc.collections = append(lc.collections, life.Board)
	}
	if in.Countdown {
		lc.names = append(lc.names, "doc/trip")
	}
	if money {
		lc.collections, lc.names = append(lc.collections, moneyCollections...), append(lc.names, moneyDocs...)
		market = t.market(ctx).Rates
	}
	var removed []RemovedOut
	w, id, failed, err := t.writeLife(ctx, c, lc, func(w *lifeWrite) error {
		removed = []RemovedOut{}
		if len(in.Habits) > 0 {
			life.NewGarden(w.Records, w.today).Settle(true) // the days behind keep what this habit made of them
		}
		for _, l := range []struct {
			kind, collection, field, where string
			args                           []string
		}{{"habit", life.Habits, "name", toolGetHabits, in.Habits}, {"book", life.Books, "title", toolGetBooks, in.Books},
			{"pin", life.Board, "words", toolGetLifePages, in.Pins}} {
			for i, arg := range l.args {
				items := w.List(l.collection)
				n, err := pick(l.kind, l.where, arg, len(items), func(i int) (string, string) { return items[i].Key, items[i].Data.Text(l.field, "") })
				if err != nil {
					return itemRefusal(lc.tool, numbered(upperFirst(l.kind), i, arg), err)
				}
				removed = append(removed, RemovedOut{Kind: l.kind, Name: items[n].Data.Text(l.field, "")})
				w.Remove(l.collection, items[n].Key)
			}
		}
		if in.Countdown {
			o := w.Get(life.Doc, "trip")
			if o == nil {
				return itemRefusal(lc.tool, "The countdown", errors.New("there is none"))
			}
			removed = append(removed, RemovedOut{Kind: "countdown", Name: o.Text("t", "")})
			w.Remove(life.Doc, "trip")
		}
		for i, id := range in.MoneyEntries {
			name, err := removeEntry(w, market, strings.TrimSpace(id))
			if err != nil {
				return itemRefusal(lc.tool, numbered("Money entry", i, ""), err)
			}
			removed = append(removed, RemovedOut{Kind: "money_entry", Name: name})
		}
		for i, arg := range in.Accounts {
			name, err := removeAccount(w, market, arg)
			if err != nil {
				return itemRefusal(lc.tool, numbered("Account", i, arg), err)
			}
			removed = append(removed, RemovedOut{Kind: "account", Name: name})
		}
		for i, arg := range in.Categories {
			m := life.ReadMoney(w.Records, market)
			key, err := categoryOf(m, arg)
			if err != nil {
				return itemRefusal(lc.tool, numbered("Category", i, arg), err)
			}
			removed = append(removed, RemovedOut{Kind: "category", Name: categoryName(m, key)})
			life.RemoveCategory(w.Records, key, w.today[:7])
		}
		countdown := ""
		if in.Countdown {
			countdown = "ended the countdown"
		}
		took := strings.ToLower(sentence(did("", len(in.Habits), "habit"), did("", len(in.Books), "book"), did("", len(in.Pins), "pin"),
			did("", len(in.MoneyEntries), "line"), did("", len(in.Accounts), "account"), did("", len(in.Categories), "category")))
		if n == 0 {
			took = ""
		} else {
			took = "removed " + took
		}
		w.say(sentence(took, countdown))
		return nil
	})
	if err != nil {
		return RemoveLifeOut{}, err
	}
	out := RemoveLifeOut{Summary: w.summary, Removed: removed, Failed: failed}
	out.ActionID, out.Undo = actionText(id)
	return out, nil
}

// removeEntry takes a line of money away. A check goes with those of its day that count as one with it, as on the page;
// an account's first one stays: without it nobody knows what is there.
func removeEntry(w *lifeWrite, market map[string]float64, id string) (string, error) {
	if o := w.Get(life.Spends, id); o != nil {
		w.Remove(life.Spends, id)
		return o.Text("name", ""), nil
	}
	o := w.Get(life.Moves, id)
	if o == nil {
		return "", fmt.Errorf("no entry has the id “%s” (%s shows them)", clip(id), toolGetMoney)
	}
	m := life.ReadMoney(w.Records, market)
	keys := []string{id}
	for _, a := range m.Now(w.today) {
		for _, l := range a.Lines {
			if !slices.Contains(l.Checks, id) {
				continue
			}
			if l.Kind == life.Opening {
				return "", errors.New("it is the first balance of its account and stays as long as the account does; to mend it write down a new check")
			}
			keys = l.Checks
		}
	}
	for _, key := range keys {
		w.Remove(life.Moves, key)
	}
	return o.Text("name", ""), nil
}

// removeAccount does what the page does (planner.svelte.ts removeAccount): it is closed today, and its past stays as it
// is. Only one with nothing but its first check, made by mistake, is erased.
func removeAccount(w *lifeWrite, market map[string]float64, arg string) (string, error) {
	m := life.ReadMoney(w.Records, market)
	a, err := accountOf(m.Open(), arg)
	if err != nil {
		return "", err
	}
	for _, now := range m.Now(w.today) {
		if now.Key != a.Key {
			continue
		}
		if !now.Mistake() {
			o := w.Get(life.Accounts, a.Key).Clone()
			o.Set("closed", w.today)
			w.Put(life.Accounts, a.Key, o)
			return accountName(a), nil
		}
	}
	for _, v := range m.Moves {
		if v.Kind == life.Check && v.Account == a.Key {
			w.Remove(life.Moves, v.Key)
		}
	}
	w.Remove(life.Accounts, a.Key)
	return accountName(a), nil
}
