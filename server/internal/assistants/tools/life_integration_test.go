//go:build integration

package tools_test

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"google.golang.org/protobuf/types/known/timestamppb"

	"todopia/server/internal/assistants/tools"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/sync/engine"
	"todopia/server/internal/sync/lifephotos"
)

// The tools of the life pages (spec docs/specs/2027-01-01-assistants-life-design.md, ADR 0101). Today is 2026-12-13 in
// Chisinau; the rates are fixedRates'.

const (
	moneyClosed   = "Money is closed to assistants. Only the person can open it, in todopia: Settings → AI assistants → What assistants may see. Tell them so."
	journalClosed = "Journal is closed to assistants. Only the person can open it, in todopia: Settings → AI assistants → What assistants may see. Tell them so."
)

// open opens both pages to assistants, as the person does in Settings.
func (e *env) open(a account) {
	e.t.Helper()
	e.settings(a, &pb.UserSettings{AssistantsMoney: true, AssistantsJournal: true}, "assistants_money", "assistants_journal")
}

// person begins an account with both pages open and an assistant connected.
func (e *env) person() (account, *mcp.ClientSession) {
	e.t.Helper()
	a := e.account()
	e.open(a)
	return a, e.connect(a.token, "")
}

// record is a record as the person's device writes one.
func record(id uuid.UUID, collection, key, data string) *pb.Mutation {
	return &pb.Mutation{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_LIFE_RECORD, Id: id.String(), Op: pb.Op_OP_CREATE,
		Mask: mask("collection", "key", "data"), Patch: &pb.Mutation_LifeRecord{LifeRecord: &pb.LifeRecord{Collection: collection, Key: key, Data: data}}}
}

func rewritten(id uuid.UUID, data string) *pb.Mutation {
	return &pb.Mutation{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_LIFE_RECORD, Id: id.String(), Op: pb.Op_OP_UPDATE,
		Mask: mask("data"), Patch: &pb.Mutation_LifeRecord{LifeRecord: &pb.LifeRecord{Data: data}}}
}

// put writes a new record as the person and answers its row's id.
func (e *env) put(a account, collection, key, data string) uuid.UUID {
	e.t.Helper()
	id := uuid.Must(uuid.NewV7())
	e.apply(a, record(id, collection, key, data))
	return id
}

// data is what the row id says; nil when it is gone.
func (e *env) data(id uuid.UUID) map[string]any {
	e.t.Helper()
	var raw string
	if err := e.pool.QueryRow(e.ctx, `SELECT coalesce((SELECT data FROM life_record WHERE id = $1), '')`, id).Scan(&raw); err != nil {
		e.t.Fatal(err)
	}
	if raw == "" {
		return nil
	}
	var out map[string]any
	if err := json.Unmarshal([]byte(raw), &out); err != nil {
		e.t.Fatal(err)
	}
	return out
}

func (e *env) lives(a account, collection string) int {
	e.t.Helper()
	return e.count(`SELECT count(*) FROM life_record WHERE workspace_id = $1 AND collection = $2`, a.ws, collection)
}

type accountAnswer struct {
	ID       string   `json:"id"`
	Name     string   `json:"name"`
	Currency string   `json:"currency"`
	Balance  *float64 `json:"balance"`
}

type entryAnswer struct {
	ID       string   `json:"id"`
	Kind     string   `json:"kind"`
	Date     string   `json:"date"`
	Name     string   `json:"name"`
	Category string   `json:"category"`
	Amount   float64  `json:"amount"`
	Currency string   `json:"currency"`
	InMain   *float64 `json:"in_main"`
	Received *float64 `json:"received"`
}

type moneyAnswer struct {
	ActionID   string          `json:"action_id"`
	Summary    string          `json:"summary"`
	Written    int             `json:"written"`
	Spent      float64         `json:"spent"`
	NotWritten float64         `json:"not_written_down"`
	Duplicates []string        `json:"duplicates"`
	LookAlikes []string        `json:"look_alikes"`
	Accounts   []accountAnswer `json:"accounts"`
	Entries    []entryAnswer   `json:"entries"`
	Checks     []struct {
		Account    string  `json:"account"`
		Difference float64 `json:"difference"`
		First      bool    `json:"first"`
	} `json:"checks"`
	Categories []struct {
		ID    string  `json:"id"`
		Name  string  `json:"name"`
		Spent float64 `json:"spent"`
		Limit float64 `json:"limit"`
	} `json:"categories"`
	Income []struct {
		Currency string  `json:"currency"`
		Amount   float64 `json:"amount"`
	} `json:"income"`
	Total      *float64 `json:"total"`
	OnHand     *float64 `json:"on_hand"`
	MonthLimit float64  `json:"month_limit"`
	Count      int      `json:"count"`
	NextPage   int      `json:"next_page"`
}

// money calls a money tool a second after whatever came before: what is written in the moment of a check is in its sum.
func (e *env) money(cs *mcp.ClientSession, tool string, args map[string]any) moneyAnswer {
	e.t.Helper()
	e.clk.add(time.Second)
	var out moneyAnswer
	e.read(cs, tool, args, &out)
	return out
}

func (e *env) record(cs *mcp.ClientSession, entries []map[string]any, extra ...map[string]any) moneyAnswer {
	e.t.Helper()
	args := map[string]any{"entries": entries}
	for _, x := range extra {
		for k, v := range x {
			args[k] = v
		}
	}
	return e.money(cs, "record_money", args)
}

func (e *env) accounts(cs *mcp.ClientSession, accounts ...map[string]any) {
	e.t.Helper()
	e.money(cs, "manage_money", map[string]any{"create_accounts": accounts})
}

// balance is what get_money says is on the account called name.
func (e *env) balance(cs *mcp.ClientSession, name string) float64 {
	e.t.Helper()
	for _, a := range e.money(cs, "get_money", map[string]any{}).Accounts {
		if a.Name == name {
			if a.Balance == nil {
				e.t.Fatalf("%s has no balance", name)
			}
			return *a.Balance
		}
	}
	e.t.Fatalf("no account is called %s", name)
	return 0
}

type obj = map[string]any

// Both pages are closed until the person opens each: every tool of them answers the one sentence, whatever else is wrong
// with the call, and nothing else tells what is behind it.
func TestLifeDoorsAreClosed(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a := e.account()
	e.put(a, "tx", "t", `{"date":"2026-12-12","amt":77,"cat":"food","name":"SecretShop"}`)
	e.put(a, "moods", "2026-12-12", `{"mood":4,"good":["SecretWin","",""],"text":"SecretWords","q":0,"checked":true}`)
	e.put(a, "doc", "keepsake:eyes-open", `{"day":"2026-12-01"}`)
	e.put(a, "doc", "keepsake:inky-fingers", `{"day":"2026-12-01"}`)
	e.put(a, "doc", "keepsake:last-page", `{"day":"2026-12-01"}`)
	cs := e.connect(a.token, "")
	before := e.lastSync(a)
	for _, c := range []struct {
		tool, want string
		args       obj
	}{
		{"get_money", moneyClosed, obj{}},
		{"get_money", moneyClosed, obj{"month": "nonsense", "category": "nonsense"}},
		{"record_money", moneyClosed, obj{"entries": []obj{{"amount": 1, "category": "food"}}}},
		{"record_money", moneyClosed, obj{"entries": []obj{}}},
		{"manage_money", moneyClosed, obj{"month_limit": 5}},
		{"remove_life_items", moneyClosed, obj{"money_entries": []string{"t"}}},
		{"remove_life_items", moneyClosed, obj{"habits": []string{"none"}, "accounts": []string{"none"}}},
		{"get_journal", journalClosed, obj{"day": "nonsense"}},
		{"write_journal", journalClosed, obj{"text": "x"}},
	} {
		if got := e.refusal(cs, c.tool, c.args); got != c.want {
			t.Errorf("%s %v: %q", c.tool, c.args, got)
		}
	}
	res := text(e.call(cs, "get_life_pages", obj{}))
	if !strings.Contains(res, "Last page") || strings.Contains(res, "Eyes open") || strings.Contains(res, "Inky fingers") {
		t.Errorf("keepsakes behind closed doors: %s", res)
	}
	for _, tool := range []string{"get_habits", "get_books", "get_life_pages", "get_lists", "get_trash", "get_goals", "find_tasks"} {
		args := obj{}
		if tool == "find_tasks" {
			args["text"] = "Secret"
		}
		if res := text(e.call(cs, tool, args)); strings.Contains(res, "Secret") {
			t.Errorf("%s tells of a closed page: %s", tool, res)
		}
	}
	if e.lastSync(a) != before {
		t.Error("a closed page was written")
	}

	// Each setting opens its own page.
	e.settings(a, &pb.UserSettings{AssistantsJournal: true}, "assistants_journal")
	if got := e.refusal(cs, "get_money", obj{}); got != moneyClosed {
		t.Errorf("the Journal opened Money: %q", got)
	}
	if res := text(e.call(cs, "get_journal", obj{})); !strings.Contains(res, "SecretWords") {
		t.Errorf("the open journal: %s", res)
	}
	if res := text(e.call(cs, "get_life_pages", obj{})); strings.Contains(res, "Eyes open") || !strings.Contains(res, "Inky fingers") {
		t.Errorf("keepsakes with the Journal open: %s", res)
	}
}

// What an assistant did behind a door it can no more undo once the person has closed it, and the answer tells nothing;
// open again, it can. A door closed between the call's beginning and its push is closed.
func TestLifeUndoBehindAClosedDoor(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a, cs := e.person()
	spent := e.record(cs, []obj{{"amount": 5, "category": "food", "name": "Bread"}})
	var wrote moneyAnswer
	e.read(cs, "write_journal", obj{"text": "Snow"}, &wrote)
	e.settings(a, &pb.UserSettings{}, "assistants_money", "assistants_journal")
	if got := e.refusal(cs, "undo_change", obj{"action": spent.ActionID}); got != moneyClosed {
		t.Errorf("undo of money: %q", got)
	}
	if got := e.refusal(cs, "undo_change", obj{"action": wrote.ActionID}); got != journalClosed {
		t.Errorf("undo of the journal: %q", got)
	}
	// Another account's action is unknown, never closed.
	_, other := e.person()
	if got := e.refusal(other, "undo_change", obj{"action": spent.ActionID}); got != noAction {
		t.Errorf("another account's: %q", got)
	}
	e.open(a)
	if out := e.undoChange(cs, spent.ActionID); out.Undone != 1 || e.lives(a, "tx") != 0 {
		t.Errorf("undo once it is open: %+v", out)
	}
	e.spy.around(func() { e.settings(a, &pb.UserSettings{}, "assistants_money") }, nil)
	if got := e.refusal(cs, "record_money", obj{"entries": []obj{{"amount": 5, "category": "food"}}}); got != moneyClosed || e.lives(a, "tx") != 0 {
		t.Errorf("closed before the push: %q", got)
	}
}

// No tool writes the person's settings: an assistant cannot open a page to itself.
func TestNoToolWritesSettings(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	_, cs := e.person()
	res, err := cs.ListTools(e.ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	for _, tool := range res.Tools {
		in, err := json.Marshal(tool.InputSchema)
		if err != nil {
			t.Fatal(err)
		}
		if strings.Contains(string(in), "assistants_money") || strings.Contains(string(in), "assistants_journal") {
			t.Errorf("%s takes a door: %s", tool.Name, in)
		}
	}
	e.accounts(cs, obj{"name": "Card", "kind": "card", "balance": 5})
	e.record(cs, []obj{{"amount": 1, "category": "fun"}})
	e.call(cs, "update_habits", obj{"create": []obj{{"name": "Walk"}}})
	e.call(cs, "manage_life_pages", obj{"countdown": obj{"title": "Sea", "date": "2027-06-01"}})
	e.spy.mu.Lock()
	defer e.spy.mu.Unlock()
	for _, push := range e.spy.pushes {
		for _, m := range push {
			if m.GetEntity() != pb.EntityKind_ENTITY_KIND_LIFE_RECORD {
				t.Errorf("a life tool wrote a %s", m.GetEntity())
			}
		}
	}
}

type habitAnswer struct {
	ID     string   `json:"id"`
	Name   string   `json:"name"`
	Done   bool     `json:"done"`
	Today  float64  `json:"today"`
	Goal   float64  `json:"goal"`
	Streak float64  `json:"streak"`
	DoneOn []string `json:"done_on"`
}

type habitsAnswer struct {
	ActionID  string        `json:"action_id"`
	Summary   string        `json:"summary"`
	Habits    []habitAnswer `json:"habits"`
	DayStreak int           `json:"day_streak"`
	Nights    []struct {
		Day, Bed, Wake string
	} `json:"nights"`
}

func (e *env) habits(cs *mcp.ClientSession, tool string, args obj) habitsAnswer {
	e.t.Helper()
	var out habitsAnswer
	e.read(cs, tool, args, &out)
	return out
}

// "Tick today's workout", "two more glasses", "I did it yesterday too": over a record of yesterday, whose unknown fields
// stay; undone, the record says what it said.
func TestHabitsAreTicked(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a, cs := e.person()
	workout := e.put(a, "habits", "w", `{"name":"Workout","goal":1,"val":1,"unit":"","streak":3,"week":[0,0,0,0,1,1],"_o":1,"_d":"2026-12-12","later":{"x":[1]}}`)
	water := e.put(a, "habits", "water", `{"name":"Drink water","goal":8,"val":5,"unit":"glasses","streak":0,"week":[0,0,0,0,0,0],"_o":2,"_d":"2026-12-13"}`)
	e.put(a, "doc", "progress", `{"day":"2026-12-13","streak":4,"freezes":1}`)
	before := e.data(workout)

	out := e.habits(cs, "update_habits", obj{"log": []obj{{"habit": "workout"}, {"habit": "water", "add": 2}}})
	if len(out.Habits) != 2 || !out.Habits[0].Done || out.Habits[0].Streak != 4 || out.Habits[1].Today != 7 || out.Habits[1].Done {
		t.Fatalf("ticked: %+v", out)
	}
	d := e.data(workout)
	if d["val"] != 1.0 || d["_d"] != "2026-12-13" || d["later"] == nil || fmt.Sprint(d["week"]) != "[0 0 0 1 1 1]" {
		t.Fatalf("the record: %v", d)
	}
	if e.lives(a, "habits") != 2 {
		t.Fatal("a second record of one habit")
	}
	// No more glasses than the app pours: four beyond the goal.
	if out := e.habits(cs, "update_habits", obj{"log": []obj{{"habit": "water", "add": 50}}}); out.Habits[0].Today != 12 || !out.Habits[0].Done {
		t.Fatalf("poured: %+v", out)
	}
	if u := e.undoChange(cs, out.ActionID); u.Undone != 1 || u.Kept != 1 || !slices.Equal(u.KeptTitles, []string{"Drink water"}) {
		t.Fatalf("undo with the water poured since: %+v", u)
	}
	if got := e.data(workout); fmt.Sprint(got) != fmt.Sprint(before) {
		t.Fatalf("undone: %v, want %v", got, before)
	}
	if e.data(water)["val"] != 12.0 {
		t.Fatal("the undo took the later glasses")
	}

	past := e.habits(cs, "update_habits", obj{"log": []obj{{"habit": "Workout", "day": "2026-12-10"}, {"habit": "Workout", "day": "2026-12-11", "done": false}}})
	if h := past.Habits[0]; h.Streak != 1 || !slices.Equal(h.DoneOn, []string{"2026-12-10", "2026-12-12"}) {
		t.Fatalf("past days: %+v", h)
	}
	for _, c := range []struct {
		log  obj
		want string
	}{
		{obj{"habit": "Swim"}, "no habit is called"},
		{obj{"habit": "Workout", "day": "2026-12-14"}, "has not come yet"},
		{obj{"habit": "Workout", "day": "2026-12-01"}, "six days before"},
		{obj{"habit": "Workout", "day": "2026-12-12", "add": 1}, "only whether it was done"},
		{obj{"habit": "Workout", "done": true, "amount": 2}, "give one of"},
	} {
		if got := e.refusal(cs, "update_habits", obj{"log": []obj{{"habit": "water", "add": 1}, c.log}}); !strings.Contains(got, c.want) {
			t.Errorf("%v: %q", c.log, got)
		}
	}
	if e.data(water)["val"] != 12.0 {
		t.Error("a refused call wrote its first item")
	}
}

// The first habit begins the day streak; adding and removing one settles it first, so that the days behind keep what the
// habits of then made of them. Undone, a habit is there with its id.
func TestHabitsComeAndGo(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a, cs := e.person()
	out := e.habits(cs, "update_habits", obj{"create": []obj{{"name": "Read", "goal": 10, "unit": "pages"}}, "log": []obj{{"habit": "read", "amount": 10}},
		"sleep": []obj{{"bed": "23:30", "wake": "07:15"}, {"day": "2026-12-12", "bed": "00:10", "wake": "08:00"}}})
	if out.Summary != "Created 1 habit, logged 1 habit and wrote down 2 nights" || !out.Habits[0].Done || len(out.Nights) != 2 || out.Nights[1].Bed != "23:30" {
		t.Fatalf("created: %+v", out)
	}
	if n := e.count(`SELECT count(*) FROM life_record WHERE workspace_id = $1 AND collection = 'doc' AND key = 'progress'`, a.ws); n != 1 {
		t.Fatal("no day streak was begun")
	}
	e.clk.add(24 * time.Hour)
	if h := e.habits(cs, "get_habits", obj{}); h.DayStreak != 1 || h.Habits[0].Done || h.Habits[0].Streak != 1 || h.Nights[0].Day != "2026-12-12" {
		t.Fatalf("the day after: %+v", h)
	}
	var gone changeAnswer
	e.read(cs, "remove_life_items", obj{"habits": []string{"Read"}}, &gone)
	if h := e.habits(cs, "get_habits", obj{}); h.DayStreak != 1 || len(h.Habits) != 0 {
		t.Fatalf("once it is gone: %+v", h)
	}
	if u := e.undoChange(cs, gone.ActionID); u.Undone != 1 || u.Kept != 0 { // the streak is settled silently
		t.Fatalf("undo: %+v", u)
	}
	if h := e.habits(cs, "get_habits", obj{}); len(h.Habits) != 1 || h.Habits[0].ID != out.Habits[0].ID || h.Habits[0].Streak != 1 {
		t.Fatalf("back: %+v", h)
	}
	// The first habit in glasses is the app's own water.
	if h := e.habits(cs, "update_habits", obj{"create": []obj{{"name": "Water", "goal": 8, "unit": "glasses"}}}); h.Habits[0].ID != "water" {
		t.Errorf("water: %+v", h)
	}
	for _, n := range []obj{{"bed": "19:00", "wake": "06:00"}, {"bed": "01:00", "wake": "13:00"}, {"bed": "8 pm", "wake": "06:00"}, {"day": "2026-12-01", "bed": "23:00", "wake": "06:00"}} {
		e.refusal(cs, "update_habits", obj{"sleep": []obj{n}})
	}
}

// "Write down coffee, 40 lei, from the card": in the account's currency, converted once by the day's rate; what the
// record says is what the app writes.
func TestMoneyIsWrittenDown(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a, cs := e.person()
	// Without accounts an expense is in the main currency and names none.
	if out := e.record(cs, []obj{{"amount": 12.346, "category": "Fun"}}); out.Entries[0].Amount != 12.35 || out.Entries[0].Name != "Fun" || out.Spent != 12.35 {
		t.Fatalf("without accounts: %+v", out)
	}
	if got := e.refusal(cs, "record_money", obj{"entries": []obj{{"kind": "income", "amount": 5}}}); !strings.Contains(got, "no accounts yet") {
		t.Errorf("income without accounts: %q", got)
	}
	e.accounts(cs, obj{"name": "Card", "kind": "card", "currency": "MDL", "balance": 1000}, obj{"kind": "cash", "currency": "EUR", "balance": 50}, obj{"name": "Dram", "kind": "cash", "currency": "AMD", "balance": 900})

	out := e.record(cs, []obj{{"amount": 40, "category": "food", "name": "Coffee", "account": "card"}})
	if w := out.Entries[0]; w.Amount != 40 || w.Currency != "MDL" || *w.InMain != 2 || *out.Accounts[0].Balance != 960 {
		t.Fatalf("coffee: %+v", out)
	}
	var raw string
	if err := e.pool.QueryRow(e.ctx, `SELECT data FROM life_record WHERE workspace_id = $1 AND key = $2`, a.ws, out.Entries[0].ID).Scan(&raw); err != nil {
		t.Fatal(err)
	}
	var d map[string]any
	_ = json.Unmarshal([]byte(raw), &d)
	if d["amt"] != 2.0 || d["own"] != 40.0 || d["cat"] != "food" || d["date"] != "2026-12-13" || d["account"] != out.Accounts[0].ID || d["at"] != float64(e.clk.now().UnixMilli()) || d["_o"] != 2.0 {
		t.Fatalf("the record %s", raw)
	}
	// A price in another currency; the only account at hand in a currency; a transfer with the rate.
	out = e.record(cs, []obj{{"amount": 8, "currency": "EUR", "category": "fun", "account": "Card", "name": "Game"}, {"amount": 4, "currency": "EUR", "category": "food", "name": "Cake"},
		{"kind": "transfer", "amount": 200, "account": "Card", "to_account": "cash"}})
	if en := out.Entries; en[0].Amount != 200 || *en[0].InMain != 10 || en[1].Amount != 4 || en[1].Currency != "EUR" || *en[2].Received != 8 || out.Spent != 15 {
		t.Fatalf("currencies: %+v", out)
	}
	if got := e.balance(cs, "Card"); got != 560 {
		t.Errorf("the card: %v", got)
	}
	if got := e.balance(cs, "cash"); got != 54 {
		t.Errorf("the cash: %v", got)
	}
	// No rate is never 1.
	for _, c := range []struct {
		entry obj
		want  string
	}{
		{obj{"amount": 100, "category": "food", "account": "Dram"}, "give it as main_amount"},
		{obj{"amount": 100, "category": "food", "account": "Card", "currency": "AMD"}, "give the amount in MDL"},
		{obj{"kind": "transfer", "amount": 100, "account": "Card", "to_account": "Dram"}, "give what came as received"},
		{obj{"amount": 100, "category": "food"}, "say which account it is: Card (MDL), cash (EUR), Dram (AMD)"},
		{obj{"amount": 100, "account": "Card"}, "needs a category"},
		{obj{"amount": 100, "category": "yachts", "account": "Card"}, "there is no category"},
		{obj{"amount": -5, "category": "food", "account": "Card"}, "above zero"},
		{obj{"amount": 5, "currency": "DOGE", "category": "food", "account": "Card"}, "does not know the currency"},
		{obj{"kind": "transfer", "amount": 5, "account": "Card", "to_account": "Card"}, "two different accounts"},
	} {
		if got := e.refusal(cs, "record_money", obj{"entries": []obj{c.entry}}); !strings.Contains(got, c.want) {
			t.Errorf("%v: %q", c.entry, got)
		}
	}
	if out := e.record(cs, []obj{{"amount": 400, "category": "food", "account": "Dram", "main_amount": 1}}); out.Spent != 1 || *out.Accounts[0].Balance != 500 {
		t.Errorf("with the person's own sum: %+v", out)
	}
	if m := e.money(cs, "get_money", obj{}); m.Spent != 30.35 || m.Count != 9 { // 12.35 + 2 + 15 + 1, and the three first checks
		t.Errorf("the month: %+v", m)
	}
}

// A statement filed twice is filed once: every line is skipped the second time, its closing check too. Two coffees of
// one sum in it are two.
func TestStatementFiledTwice(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a, cs := e.person()
	e.accounts(cs, obj{"name": "Card", "kind": "card", "balance": 1000})
	e.clk.add(24 * time.Hour)
	lines := []obj{{"kind": "income", "amount": 500, "name": "Salary"}}
	for i := range 28 {
		lines = append(lines, obj{"amount": 10 + i, "category": "food", "name": fmt.Sprintf("Shop %d", i), "date": "2026-12-14"})
	}
	lines = append(lines, obj{"amount": 3, "category": "food", "name": "Coffee"}, obj{"amount": 3, "category": "food", "name": "COFFEE "},
		obj{"kind": "check", "amount": 800})
	statement := obj{"account": "Card", "summary": "Card, 14 December"}

	first := e.record(cs, lines, statement)
	// 1000 + 500 - (10 + … + 37) - 6 = 836: 36 is not written down.
	if first.Written != 32 || len(first.Duplicates) != 0 || first.Summary != "Card, 14 December" || len(first.Checks) != 1 || first.Checks[0].Difference != -36 || e.balance(cs, "Card") != 800 {
		t.Fatalf("filed: %+v", first)
	}
	sync, records := e.lastSync(a), e.lives(a, "tx")
	second := e.record(cs, lines, statement)
	if second.Written != 0 || second.ActionID != "" || second.Summary != "Nothing was changed" || len(second.Duplicates) != 21 || second.Duplicates[20] != "and 12 more" {
		t.Fatalf("filed again: %+v", second)
	}
	if e.lastSync(a) != sync || e.lives(a, "tx") != records {
		t.Fatal("the second filing wrote something")
	}
	// A third coffee is new; what the person wrote by hand under another name is pointed at.
	third := e.record(cs, []obj{{"amount": 3, "category": "food", "name": "coffee"}, {"amount": 3, "category": "food", "name": "Coffee"}, {"amount": 3, "category": "food", "name": "coffee"}})
	if third.Written != 1 || len(third.Duplicates) != 2 {
		t.Errorf("three coffees over two: %+v", third)
	}
	alike := e.record(cs, []obj{{"amount": 10, "category": "food", "name": "SHOP NR 0 SRL"}})
	if alike.Written != 1 || len(alike.LookAlikes) != 1 || !strings.Contains(alike.LookAlikes[0], "Shop 0") {
		t.Errorf("another name: %+v", alike)
	}
	if out := e.record(cs, lines[1:3], obj{"allow_duplicates": true}); out.Written != 2 || len(out.LookAlikes) != 0 {
		t.Errorf("asked otherwise: %+v", out)
	}
	if m := e.money(cs, "get_money", obj{"text": "shop"}); m.NotWritten != 0 || m.Count != 31 {
		t.Errorf("one shop: %+v", m)
	}
	if m := e.money(cs, "get_money", obj{}); m.NotWritten != 36 || m.Income[0].Amount != 500 || m.NextPage != 2 || len(m.Entries) != 30 {
		t.Errorf("the month: %+v", m)
	}
	// The whole statement goes with one undo: 32 lines, and the balance is the first check's with what came after.
	if u := e.undoChange(cs, first.ActionID); u.Undone != 32 || u.Kept != 0 {
		t.Errorf("undo: %+v", u)
	}
	if got := e.balance(cs, "Card"); got != 1000-3-10-10-11 {
		t.Errorf("after the undo: %v", got)
	}
}

// At most a push in a call; a problem with any line changes nothing and names it.
func TestStatementIsCheckedFirst(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a, cs := e.person()
	lines := make([]obj, 101)
	for i := range lines {
		lines[i] = obj{"amount": i + 1, "category": "food"}
	}
	if got := e.refusal(cs, "record_money", obj{"entries": lines}); !strings.Contains(got, "At most 100 entries") {
		t.Errorf("101 lines: %q", got)
	}
	if out := e.record(cs, lines[:100]); out.Written != 100 || out.Entries != nil {
		t.Errorf("100 lines: %+v", out)
	}
	lines[50]["category"] = ""
	if got := e.refusal(cs, "record_money", obj{"entries": lines[20:60]}); !strings.HasPrefix(got, "Entry 31: an expense needs a category") || e.lives(a, "tx") != 100 {
		t.Errorf("one bad line: %q", got)
	}
}

// Accounts as the page keeps them: a first check with the account, a currency only while nothing else is written, and a
// removal that closes one that was used and leaves the months as they were.
func TestAccountsAreManaged(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a, cs := e.person()
	e.accounts(cs, obj{"name": "Card", "kind": "card", "currency": "MDL", "balance": 1000}, obj{"name": "Deposit", "kind": "savings", "balance": 300})
	if m := e.money(cs, "get_money", obj{}); *m.OnHand != 50 || *m.Total != 350 {
		t.Fatalf("on hand with savings set aside, and everything: %+v", m)
	}
	if got := e.refusal(cs, "manage_money", obj{"create_accounts": []obj{{"name": "card", "kind": "cash", "balance": 1}}}); !strings.Contains(got, "is there already") {
		t.Errorf("a second Card: %q", got)
	}
	e.money(cs, "manage_money", obj{"update_accounts": []obj{{"account": "Card", "currency": "EUR"}}})
	e.record(cs, []obj{{"amount": 80, "category": "food", "account": "Card", "name": "Shop"}, {"kind": "check", "amount": 840, "account": "Card"}, {"kind": "transfer", "amount": 40, "account": "Card", "to_account": "Deposit"}})
	if got := e.refusal(cs, "manage_money", obj{"update_accounts": []obj{{"account": "Card", "currency": "MDL"}}}); !strings.Contains(got, "its currency can only change") {
		t.Errorf("the currency of a used account: %q", got)
	}
	month := e.money(cs, "get_money", obj{})
	if month.Spent != 200 || month.NotWritten != 100 { // 80 EUR and the 80 EUR the check found missing, at 1.25
		t.Fatalf("the month: %+v", month)
	}
	// Mended, an expense keeps the rate it was written by.
	shop := month.Entries[slices.IndexFunc(month.Entries, func(x entryAnswer) bool { return x.Name == "Shop" })].ID
	mended := e.money(cs, "manage_money", obj{"update_entries": []obj{{"id": shop, "amount": 40, "category": "home", "name": "Market"}}})
	if en := mended.Entries[0]; en.Amount != 40 || *en.InMain != 50 || en.Category != "home" || en.Name != "Market" {
		t.Errorf("mended: %+v", en)
	}
	e.undoChange(cs, mended.ActionID)

	var gone changeAnswer
	e.read(cs, "remove_life_items", obj{"accounts": []string{"Card"}}, &gone)
	after := e.money(cs, "get_money", obj{})
	if after.Spent != 200 || after.NotWritten != 100 || len(after.Accounts) != 1 || *after.Total != 350 || e.balance(cs, "Deposit") != 350 {
		t.Errorf("once the card is closed: %+v", after)
	}
	if e.lives(a, "accounts") != 2 || e.lives(a, "moves") != 4 {
		t.Error("a closed account lost its records")
	}
	if past := e.money(cs, "get_money", obj{"account": "Card"}); past.Count != 5 { // the shop, what was missing, two checks and the transfer
		t.Errorf("what was on the closed card: %+v", past)
	}
	if got := e.refusal(cs, "record_money", obj{"entries": []obj{{"amount": 1, "category": "food", "account": "Card"}}}); !strings.Contains(got, "Card") {
		t.Errorf("paid from a closed card: %q", got)
	}
	// Its name is free again.
	e.undoChange(cs, e.money(cs, "manage_money", obj{"create_accounts": []obj{{"name": "Card", "kind": "card", "balance": 1}}}).ActionID)
	if u := e.undoChange(cs, gone.ActionID); u.Kept != 0 || e.balance(cs, "Card") != 800 {
		t.Errorf("the card back: %+v", u)
	}
	if again := e.money(cs, "get_money", obj{}); again.Spent != 200 || again.NotWritten != 100 {
		t.Errorf("the month with it: %+v", again)
	}
	// One made by mistake is erased.
	e.accounts(cs, obj{"name": "Oops", "kind": "cash", "balance": 7})
	e.read(cs, "remove_life_items", obj{"accounts": []string{"Oops"}}, &gone)
	if e.lives(a, "accounts") != 2 || e.lives(a, "moves") != 4 {
		t.Error("an account made by mistake left something behind")
	}
	// The first check stays: without it nobody knows what is there.
	for _, en := range e.money(cs, "get_money", obj{"kind": "check", "account": "Deposit"}).Entries {
		if got := e.refusal(cs, "remove_life_items", obj{"money_entries": []string{en.ID}}); !strings.Contains(got, "first balance") {
			t.Errorf("the first check: %q", got)
		}
	}
}

// Categories as the page keeps them: the person's own beside ours, a limit from this month on, and a removal that leaves the
// name to what was spent.
func TestCategoriesAreManaged(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a, cs := e.person()
	of := func(m moneyAnswer, name string) int {
		for i, c := range m.Categories {
			if c.Name == name {
				return i
			}
		}
		return -1
	}
	made := e.money(cs, "manage_money", obj{"categories": []obj{{"name": "Kids", "picture": "👶", "limit": 120}}, "limits": []obj{{"category": "food", "limit": 300}, {"category": "Kids", "limit": 150}}})
	if made.Summary != "Wrote 1 category and set 2 limits" {
		t.Errorf("summary %q", made.Summary)
	}
	e.record(cs, []obj{{"amount": 20, "category": "kids", "name": "Toys"}})
	m := e.money(cs, "get_money", obj{})
	if i := of(m, "Kids"); i < 0 || m.Categories[i].Spent != 20 || m.Categories[i].Limit != 150 || m.MonthLimit != 450 {
		t.Fatalf("with a category of their own: %+v", m)
	}
	e.money(cs, "manage_money", obj{"categories": []obj{{"category": "Kids", "name": "Family"}, {"category": "food", "name": "Groceries"}}})
	for _, bad := range []struct {
		in   obj
		want string
	}{
		{obj{"name": "family"}, "is there already"}, {obj{"name": " "}, "is missing"}, {obj{"name": "Pets", "picture": "dog"}, "one emoji"},
		{obj{"category": "Kids", "name": "Pets"}, "there is no category"},
	} {
		if got := e.refusal(cs, "manage_money", obj{"categories": []obj{bad.in}}); !strings.Contains(got, bad.want) {
			t.Errorf("%v: %q", bad.in, got)
		}
	}

	var gone changeAnswer
	e.read(cs, "remove_life_items", obj{"categories": []string{"Family", "Groceries"}}, &gone)
	after := e.money(cs, "get_money", obj{})
	if i := of(after, "Family"); i < 0 || after.Categories[i].Spent != 20 || of(after, "Groceries") >= 0 || after.MonthLimit != 0 {
		t.Errorf("once they are gone: %+v", after)
	}
	if got := e.refusal(cs, "record_money", obj{"entries": []obj{{"amount": 1, "category": "Family"}}}); !strings.Contains(got, "there is no category") {
		t.Errorf("filed under a removed one: %q", got)
	}
	if e.lives(a, "budgets") != 2 {
		t.Error("a removed category is no record any more: ours would come back")
	}
	if u := e.undoChange(cs, gone.ActionID); u.Kept != 0 {
		t.Errorf("both back: %+v", u)
	}
	if back := e.money(cs, "get_money", obj{}); of(back, "Groceries") < 0 || back.MonthLimit != 450 {
		t.Errorf("both back: %+v", back)
	}
}

type journalAnswer struct {
	ActionID string `json:"action_id"`
	Day      struct {
		Day, Mood, Win, Thanks, Text string
	} `json:"day"`
}

// An assistant adds to a day; what is there stays unless the person asked otherwise. Undone part by part: the mood the
// person picked since stays, the words go.
func TestJournalIsAddedTo(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a, cs := e.person()
	id := e.put(a, "moods", "2026-12-13", `{"mood":null,"good":["Slept well","",""],"text":"Snow.","q":2,"checked":false,"extra":1}`)
	write := func(args obj) journalAnswer {
		t.Helper()
		var out journalAnswer
		e.read(cs, "write_journal", args, &out)
		return out
	}
	out := write(obj{"text": "Soup with Ana.", "win": "Called mum", "thanks": "Ana"})
	if out.Day.Text != "Snow.\n\nSoup with Ana." || out.Day.Win != "Slept well; Called mum" || out.Day.Thanks != "Ana" {
		t.Fatalf("added: %+v", out)
	}
	if d := e.data(id); d["extra"] != 1.0 || d["q"] != 2.0 || d["mood"] != nil {
		t.Fatalf("the record: %v", d)
	}
	if again := write(obj{"text": "Soup with Ana.", "win": "Called mum", "thanks": "Ana"}); again.ActionID != "" || again.Day.Text != out.Day.Text {
		t.Fatalf("sent twice: %+v", again)
	}
	d := e.data(id)
	d["mood"], d["checked"] = 4, true
	b, _ := json.Marshal(d)
	e.apply(a, rewritten(id, string(b))) // the person picks a mood
	if u := e.undoChange(cs, out.ActionID); u.Undone != 1 || u.Kept != 0 {
		t.Fatalf("undo: %+v", u)
	}
	if d := e.data(id); d["text"] != "Snow." || d["mood"] != 4.0 || fmt.Sprint(d["good"]) != "[Slept well  ]" {
		t.Fatalf("undone: %v", d)
	}
	out = write(obj{"text": "All new.", "replace": true})
	if out.Day.Text != "All new." || out.Day.Win != "Slept well" {
		t.Fatalf("replaced: %+v", out)
	}
	if out := write(obj{"day": "2026-12-11", "mood": "Happy"}); out.Day.Mood != "happy" || e.lives(a, "moods") != 2 {
		t.Fatalf("another day: %+v", out)
	}
	for _, args := range []obj{{}, {"day": "2026-12-14", "text": "x"}, {"mood": "angry"}} {
		e.refusal(cs, "write_journal", args)
	}
	// Too long for a record: refused in words, nothing is cut.
	if got := e.refusal(cs, "write_journal", obj{"text": strings.Repeat("я", 70000)}); !strings.Contains(got, "128 KB") || e.data(id)["text"] != "All new." {
		t.Errorf("too long: %q", got)
	}
}

// pictures is the tests' keeper of pictures: a link with "bad" in it leads nowhere.
type pictures struct{}

func (pictures) Add(_ context.Context, _, _ uuid.UUID, address string) (uuid.UUID, float64, error) {
	if strings.Contains(address, "bad") {
		return uuid.Nil, 0, lifephotos.ErrNotReached
	}
	return uuid.MustParse("01938c3e-0000-7000-8000-00000000000a"), 0.66, nil
}

// "Add these five books with covers": a cover that cannot be had fails no book, a book that is there is not added.
func TestBooksAreAdded(t *testing.T) {
	t.Parallel()
	e := newEnv(t, func(c *envConfig) { c.pictures = pictures{} })
	a, cs := e.person()
	old := e.put(a, "books", "old", `{"title":"Emma","author":"Jane Austen","c":"#111","art":"sun","shelf":"now","page":100,"pages":400,"stars":0,"_o":1}`)
	var out struct {
		ActionID string           `json:"action_id"`
		Books    []map[string]any `json:"books"`
		Notes    []string         `json:"notes"`
	}
	e.read(cs, "manage_books", obj{"create": []obj{{"title": "Dune", "cover_url": "https://x.test/good.jpg"}, {"title": "Ulysses", "cover_url": "https://x.test/bad.jpg"},
		{"title": " emma ", "author": "Jane Austen"}, {"title": "Solaris", "finished": "2026-11-02", "stars": 5}}}, &out)
	if len(out.Books) != 3 || out.Books[0]["cover"] != true || out.Books[1]["cover"] != false || out.Books[2]["shelf"] != "finished" || len(out.Notes) != 2 {
		t.Fatalf("added: %+v", out)
	}
	var shelf struct {
		Books []struct{ Title, Shelf string } `json:"books"`
	}
	e.read(cs, "get_books", obj{}, &shelf)
	if got := fmt.Sprint(shelf.Books); got != "[{Emma reading} {Dune want} {Ulysses want} {Solaris finished}]" {
		t.Fatalf("the shelves: %s", got)
	}
	e.read(cs, "manage_books", obj{"update": []obj{{"book": "Emma", "page": 400}}}, &out)
	if d := e.data(old); d["shelf"] != "done" || d["done"] != "2026-12-13" || d["page"] != 400.0 {
		t.Fatalf("read to its end: %v", d)
	}
	e.undoChange(cs, out.ActionID)
	if d := e.data(old); d["shelf"] != "now" || d["done"] != nil || d["page"] != 100.0 || d["_o"] != 1.0 {
		t.Fatalf("undone: %v", d)
	}
	e.refusal(cs, "manage_books", obj{"update": []obj{{"book": "Emma", "page": 401}}})
}

// Pins, the countdown and the check-in; what is taken away comes back with its id, unless something stands in its place.
func TestLifePagesAndRemoval(t *testing.T) {
	t.Parallel()
	e := newEnv(t, func(c *envConfig) { c.pictures = pictures{} })
	a, cs := e.person()
	e.put(a, "doc", "reset", `{"week":"2026-12-01","closed":true,"well":"Old words","focus":["g1"]}`)
	var made, gone struct {
		ActionID string `json:"action_id"`
		Summary  string `json:"summary"`
		Pins     []struct {
			ID string `json:"id"`
		} `json:"pins"`
		CheckIn struct {
			Remember string   `json:"remember"`
			Focus    []string `json:"focus"`
			Done     bool     `json:"done"`
		} `json:"check_in"`
	}
	e.read(cs, "manage_life_pages", obj{"create_pins": []obj{{"words": "Less"}, {"picture_url": "https://x.test/sea.jpg", "caption": "Sea"}},
		"countdown": obj{"title": "Lisbon", "date": "2027-03-12"}, "check_in": obj{"remember": "The light"}}, &made)
	if len(made.Pins) != 2 || made.CheckIn.Remember != "The light" || made.CheckIn.Done || !slices.Equal(made.CheckIn.Focus, []string{"g1"}) {
		t.Fatalf("made: %+v", made)
	}
	e.read(cs, "remove_life_items", obj{"pins": []string{made.Pins[0].ID}, "countdown": true}, &gone)
	if gone.Summary != "Removed 1 pin and ended the countdown" || e.lives(a, "board") != 1 {
		t.Fatalf("removed: %+v", gone)
	}
	e.put(a, "doc", "trip", `{"t":"Rome","date":"2027-05-01"}`) // the person counts to something else since
	if u := e.undoChange(cs, gone.ActionID); u.Undone != 1 || u.Kept != 1 || e.lives(a, "board") != 2 {
		t.Fatalf("undo: %+v", u)
	}
	if n := e.count(`SELECT count(*) FROM life_record WHERE workspace_id = $1 AND key = 'trip'`, a.ws); n != 1 {
		t.Fatalf("%d countdowns", n)
	}
}

// Of two rows of one name the later counts and is the one written; removed, both go, and undone one comes back.
func TestTwoRowsOfOneName(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a, cs := e.person()
	first := e.put(a, "habits", "h", `{"name":"Walk","goal":1,"val":0,"_d":"2026-12-13"}`)
	e.clk.add(time.Second)
	later := e.put(a, "habits", "h", `{"name":"Long walk","goal":1,"val":0,"_d":"2026-12-13"}`)
	e.habits(cs, "update_habits", obj{"log": []obj{{"habit": "Long walk"}}})
	if e.data(first)["val"] != 0.0 || e.data(later)["val"] != 1.0 {
		t.Fatal("the row that does not count was written")
	}
	var gone changeAnswer
	e.read(cs, "remove_life_items", obj{"habits": []string{"Long walk"}}, &gone)
	if e.lives(a, "habits") != 0 {
		t.Fatal("a row of the removed habit stays")
	}
	if u := e.undoChange(cs, gone.ActionID); u.Undone != 1 || u.Kept != 0 || e.data(first) != nil || e.data(later)["name"] != "Long walk" {
		t.Fatalf("undo: %+v", u)
	}
}

// A device writes between the call's beginning and its push: the change is made over what it wrote.
func TestLifeWriteKeepsWhatCameBetween(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a, cs := e.person()
	id := e.put(a, "moods", "2026-12-13", `{"mood":1,"good":["","",""],"text":"Morning.","q":0,"checked":true}`)
	e.spy.around(func() {
		e.apply(a, rewritten(id, `{"mood":3,"good":["","",""],"text":"Morning. And noon.","q":0,"checked":true}`))
	}, nil)
	e.call(cs, "write_journal", obj{"text": "Evening."})
	if d := e.data(id); d["text"] != "Morning. And noon.\n\nEvening." || d["mood"] != 3.0 {
		t.Fatalf("the phone's words: %v", d)
	}
}

// A created record the person changed since stays and is counted; one put behind another is not changed by that.
func TestUndoKeepsWhatThePersonMadeOfIt(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	a, cs := e.person()
	out := e.record(cs, []obj{{"amount": 5, "category": "food", "name": "Bread"}, {"amount": 6, "category": "food", "name": "Milk"}})
	var id uuid.UUID
	if err := e.pool.QueryRow(e.ctx, `SELECT id FROM life_record WHERE workspace_id = $1 AND key = $2`, a.ws, out.Entries[0].ID).Scan(&id); err != nil {
		t.Fatal(err)
	}
	d := e.data(id)
	d["name"] = "Good bread"
	b, _ := json.Marshal(d)
	e.apply(a, rewritten(id, string(b)))
	if u := e.undoChange(cs, out.ActionID); u.Undone != 1 || u.Kept != 1 || !slices.Equal(u.KeptTitles, []string{"Good bread"}) || e.lives(a, "tx") != 1 {
		t.Fatalf("undo: %+v", u)
	}
}

// Without access nothing is written and no picture is fetched; reading goes on. A view-only assistant writes nothing.
func TestLifeWritesNeedAccess(t *testing.T) {
	t.Parallel()
	e := newEnv(t, func(c *envConfig) { c.pictures = noPictures{t} })
	a, cs := e.person()
	until := e.clk.now().Add(-time.Hour)
	if err := e.eng.ApplySystemFn(e.ctx, a.ws, func(ctx context.Context, tx *engine.SystemTx) error {
		return tx.Apply(ctx, []*pb.Mutation{{ClientMutId: uuid.NewString(), Entity: pb.EntityKind_ENTITY_KIND_ENTITLEMENT, Id: a.user.String(),
			Op: pb.Op_OP_CREATE, Mask: mask("user_id", "plan", "access_until", "trial_ends_at"), Patch: &pb.Mutation_Entitlement{Entitlement: &pb.Entitlement{
				UserId: a.user.String(), Plan: pb.Plan_PLAN_TRIAL, AccessUntil: timestamppb.New(until), TrialEndsAt: timestamppb.New(until)}}}})
	}); err != nil {
		t.Fatal(err)
	}
	for tool, args := range map[string]obj{"record_money": {"entries": []obj{{"amount": 1, "category": "food"}}}, "write_journal": {"text": "x"},
		"manage_books": {"create": []obj{{"title": "Dune", "cover_url": "https://x.test/good.jpg"}}}} {
		if got := e.refusal(cs, tool, args); !strings.HasPrefix(got, "Your todopia trial has ended") {
			t.Errorf("%s: %q", tool, got)
		}
	}
	if e.count(`SELECT count(*) FROM life_record WHERE workspace_id = $1`, a.ws) != 0 || e.count(`SELECT count(*) FROM assistant_action`) != 0 {
		t.Error("a write without access left something")
	}
	e.money(cs, "get_money", obj{})
	e.setCaller(a, func(c *tools.Caller) { c.Write = false })
	if got := e.refusal(cs, "record_money", obj{"entries": []obj{{"amount": 1, "category": "food"}}}); got != "This assistant was connected with view-only access." {
		t.Errorf("view-only: %q", got)
	}
}

type noPictures struct{ t *testing.T }

func (n noPictures) Add(context.Context, uuid.UUID, uuid.UUID, string) (uuid.UUID, float64, error) {
	n.t.Error("a picture was fetched without access")
	return uuid.Nil, 0, lifephotos.ErrNotReached
}

// Nothing of money or the journal reaches the log, a refusal's words included.
func TestLifeLogsCarryNoContent(t *testing.T) {
	t.Parallel()
	e := newEnv(t, func(c *envConfig) { c.pictures = pictures{} })
	a, cs := e.person()
	e.accounts(cs, obj{"name": "Hush", "kind": "card", "balance": 98765})
	e.record(cs, []obj{{"amount": 43210, "category": "care", "name": "Clinic"}})
	e.refusal(cs, "record_money", obj{"entries": []obj{{"amount": 1, "category": "Casino", "name": "Clinic"}}})
	e.call(cs, "write_journal", obj{"text": "Dear diary"})
	e.call(cs, "manage_books", obj{"create": []obj{{"title": "Memoir", "cover_url": "https://x.test/bad.jpg"}}})
	e.money(cs, "get_money", obj{"text": "Clinic"})
	for _, r := range e.recs.all() {
		r.Attrs(func(at slog.Attr) bool {
			for _, secret := range []string{"Hush", "98765", "43210", "Clinic", "Casino", "diary", "Memoir", "x.test", a.token} {
				if strings.Contains(at.Value.String(), secret) {
					t.Errorf("log attr %s=%q carries %q", at.Key, at.Value, secret)
				}
			}
			return true
		})
	}
}
