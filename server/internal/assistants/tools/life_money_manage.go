package tools

import (
	"context"
	"errors"
	"fmt"
	"math"
	"slices"
	"strings"

	"github.com/modelcontextprotocol/go-sdk/mcp"

	"todopia/server/internal/planner/life"
)

const toolManageMoney = "manage_money"

// NewAccount is one account manage_money creates.
type NewAccount struct {
	Name     string  `json:"name,omitempty" jsonschema:"What the person calls it; it is called by its kind when absent. At most 60 characters."`
	Kind     string  `json:"kind" jsonschema:"cash, card, savings or invest."`
	Currency string  `json:"currency,omitempty" jsonschema:"As EUR; the person's main one when absent."`
	Balance  float64 `json:"balance" jsonschema:"How much is there now. Ask the person, never guess."`
	SetAside *bool   `json:"set_aside,omitempty" jsonschema:"true keeps it out of the money for spending; when absent true for savings and invest."`
}

// AccountPatch is one account's change: what is left out stays.
type AccountPatch struct {
	Account  string  `json:"account" jsonschema:"Its id or name."`
	Name     *string `json:"name,omitempty"`
	Kind     string  `json:"kind,omitempty"`
	Currency string  `json:"currency,omitempty" jsonschema:"Only while nothing but its first balance is written down."`
	SetAside *bool   `json:"set_aside,omitempty"`
	Reopen   bool    `json:"reopen,omitempty" jsonschema:"true opens a closed account again, as if it had never been closed."`
	Before   string  `json:"before,omitempty" jsonschema:"Puts it right before this account (id or name)."`
	After    string  `json:"after,omitempty" jsonschema:"Puts it right after this account."`
}

// RateIn is an exchange rate of the person's own.
type RateIn struct {
	From string  `json:"from" jsonschema:"As USD."`
	To   string  `json:"to" jsonschema:"As MDL."`
	Rate float64 `json:"rate" jsonschema:"How much of to one from is (18.2); 0 takes the person's own rate away and the day's is used again."`
}

// CategoryIn is a new category of expenses, or a change of one.
type CategoryIn struct {
	Category string  `json:"category,omitempty" jsonschema:"Of one that is changed: its id or name."`
	Name     string  `json:"name,omitempty" jsonschema:"At most 40 characters; a new one needs it."`
	Picture  string  `json:"picture,omitempty" jsonschema:"One emoji."`
	Color    string  `json:"color,omitempty" jsonschema:"red, orange, yellow, green, grey green, light blue, blue, violet, pink or brown."`
	Before   string  `json:"before,omitempty" jsonschema:"Puts it right before this category (id or name)."`
	After    string  `json:"after,omitempty" jsonschema:"Puts it right after this category."`
	Limit    float64 `json:"limit,omitempty" jsonschema:"Of a new one: its limit for a month, in the main currency."`
}

// LimitIn is a category's limit for a month.
type LimitIn struct {
	Category string  `json:"category" jsonschema:"Its id or name."`
	Limit    float64 `json:"limit" jsonschema:"In the main currency; 0 takes it away."`
}

// EntryPatch mends one line of money: what is left out stays.
type EntryPatch struct {
	ID       string   `json:"id" jsonschema:"Its id (get_money)."`
	Date     string   `json:"date,omitempty"`
	Name     *string  `json:"name,omitempty"`
	Category string   `json:"category,omitempty"`
	Amount   *float64 `json:"amount,omitempty" jsonschema:"In the currency it is shown in; of a check the balance that was counted."`
	Received *float64 `json:"received,omitempty" jsonschema:"Of a transfer: what came to the other account, in its currency."`
	Account  string   `json:"account,omitempty" jsonschema:"Of an expense or income: another account it was paid from or came to. With another currency give amount too."`
}

// ManageMoneyIn is manage_money's input.
type ManageMoneyIn struct {
	CreateAccounts []NewAccount   `json:"create_accounts,omitempty"`
	UpdateAccounts []AccountPatch `json:"update_accounts,omitempty"`
	Categories     []CategoryIn   `json:"categories,omitempty" jsonschema:"Creates a category of expenses, or changes the one category names."`
	Limits         []LimitIn      `json:"limits,omitempty" jsonschema:"Limits of categories from this month on; the months before keep theirs."`
	MonthLimit     *float64       `json:"month_limit,omitempty" jsonschema:"What the person wants to spend in a month in all; it goes before the categories' limits. 0 takes it away."`
	UpdateEntries  []EntryPatch   `json:"update_entries,omitempty" jsonschema:"Mends what is written down: expenses, income, transfers, checks."`
	Rates          []RateIn       `json:"rates,omitempty" jsonschema:"The person's own exchange rates, used from now on before the day's. What is written down keeps its worth."`
	Zone           string         `json:"zone,omitempty" jsonschema:"An IANA time zone (Europe/Berlin) when the person says where they are; theirs when absent."`
	Summary        string         `json:"summary,omitempty" jsonschema:"The change in one line of at most 120 characters, as the person will see it in todopia."`
}

// ManageMoneyOut is manage_money's answer.
type ManageMoneyOut struct {
	ActionID   string        `json:"action_id,omitempty" jsonschema:"The id of this change, which names it to undo it; absent when nothing changed."`
	Summary    string        `json:"summary"`
	Accounts   []AccountOut  `json:"accounts" jsonschema:"The accounts the call touched, as they are now."`
	Categories []CategoryOut `json:"categories" jsonschema:"The categories the call created or renamed, with their ids; spent is not worked out."`
	Limits     []LimitIn     `json:"limits" jsonschema:"The limits the call set."`
	Entries    []EntryOut    `json:"entries" jsonschema:"The mended entries as they are now."`
	Failed     []Failure     `json:"failed"`
	Undo       string        `json:"undo,omitempty" jsonschema:"Where the person undoes the change; tell them."`
}

func addManageMoney(s *mcp.Server, t *toolset) {
	add(s, t, writeTool(toolManageMoney, "Accounts and limits",
		"Creates and changes the person's accounts and categories and their order, opens a closed account again, sets what they want to spend in a month, in all or by "+
			"category, their own exchange rates, and mends any line that is written down wrongly. The main currency is a setting (update_settings). A new account needs its balance. To say what is on an account now use record_money with "+
			"a check; to take an account, a category or an entry away use remove_life_items. Works while the person lets assistants see Money.", false), t.manageMoney)
}

func (t *toolset) manageMoney(ctx context.Context, c Caller, in ManageMoneyIn) (ManageMoneyOut, error) {
	lc, err := t.startLife(ctx, c, toolManageMoney, in.Summary, in.Zone, doorMoney)
	if err != nil {
		return ManageMoneyOut{}, err
	}
	n := len(in.CreateAccounts) + len(in.UpdateAccounts) + len(in.Categories) + len(in.Limits) + len(in.UpdateEntries) + len(in.Rates)
	if in.MonthLimit != nil {
		n++
	}
	switch {
	case n == 0:
		return ManageMoneyOut{}, &refusal{msg: "Say what to change: an account, a category, a limit, a rate or an entry."}
	case n > maxOrganize:
		return ManageMoneyOut{}, &refusal{msg: fmt.Sprintf("At most %d changes in one call; this one has %d: send them in parts.", maxOrganize, n)}
	}
	table := t.market(ctx)
	lc.collections, lc.names = moneyCollections, moneyDocs
	out := ManageMoneyOut{}
	w, id, failed, err := t.writeLife(ctx, c, lc, func(w *lifeWrite) error {
		out = ManageMoneyOut{Accounts: []AccountOut{}, Categories: []CategoryOut{}, Limits: []LimitIn{}, Entries: []EntryOut{}}
		var accounts, entries []string
		for i, r := range in.Rates {
			if err := setRate(w, r); err != nil {
				return itemRefusal(lc.tool, numbered("Rate", i, r.From+"/"+r.To), err)
			}
		}
		for i, a := range in.CreateAccounts {
			key, err := createAccount(w, table.Rates, a)
			if err != nil {
				return itemRefusal(lc.tool, numbered("New account", i, a.Name), err)
			}
			accounts = append(accounts, key)
		}
		for i, p := range in.UpdateAccounts {
			key, err := changeAccount(w, table.Rates, p)
			if err != nil {
				return itemRefusal(lc.tool, numbered("Account change", i, p.Account), err)
			}
			accounts = append(accounts, key)
		}
		limit := func(v float64) error {
			if math.IsNaN(v) || v < 0 || v > maxSum {
				return errors.New("a limit is a sum of 0 or more")
			}
			return nil
		}
		for i, c := range in.Categories {
			err := limit(c.Limit)
			var key string
			if err == nil {
				key, err = putCategory(w, c)
			}
			if err != nil {
				return itemRefusal(lc.tool, numbered("Category", i, c.Name), err)
			}
			out.Categories = append(out.Categories, CategoryOut{ID: key, Name: categoryName(life.ReadMoney(w.Records, nil), key), Limit: life.Cents(c.Limit)})
		}
		m := life.ReadMoney(w.Records, table.Rates)
		for i, l := range in.Limits {
			key, err := categoryOf(m, l.Category)
			if err == nil {
				err = limit(l.Limit)
			}
			if err != nil {
				return itemRefusal(lc.tool, numbered("Limit", i, l.Category), err)
			}
			life.PutLimit(w.Records, key, l.Limit, w.today[:7])
			out.Limits = append(out.Limits, LimitIn{Category: key, Limit: life.Cents(l.Limit)})
		}
		if in.MonthLimit != nil {
			if err := limit(*in.MonthLimit); err != nil {
				return itemRefusal(lc.tool, "The month's limit", err)
			}
			life.PutLimit(w.Records, life.MonthBudget, *in.MonthLimit, w.today[:7])
			out.Limits = append(out.Limits, LimitIn{Category: life.MonthBudget, Limit: life.Cents(*in.MonthLimit)})
		}
		for i, p := range in.UpdateEntries {
			if slices.Contains(entries, strings.TrimSpace(p.ID)) {
				return itemRefusal(lc.tool, numbered("Entry", i, ""), errors.New("it is mended earlier in this call: give each entry once"))
			}
			if err := changeEntry(w, m, p); err != nil {
				return itemRefusal(lc.tool, numbered("Entry", i, ""), err)
			}
			entries = append(entries, strings.TrimSpace(p.ID))
		}
		m = life.ReadMoney(w.Records, table.Rates)
		for _, a := range m.Now(w.today) {
			if slices.Contains(accounts, a.Key) {
				out.Accounts = append(out.Accounts, accountOut(m, a))
			}
		}
		for _, s := range m.Spends {
			if slices.Contains(entries, s.Key) {
				out.Entries = append(out.Entries, spendOut(m, s))
			}
		}
		for _, v := range m.Moves {
			if slices.Contains(entries, v.Key) {
				out.Entries = append(out.Entries, moveOut(m, v))
			}
		}
		w.say(sentence(did("created", len(in.CreateAccounts), "account"), did("changed", len(in.UpdateAccounts), "account"), did("wrote", len(in.Categories), "category"), did("set", len(out.Limits), "limit"), did("mended", len(entries), "line"), did("set", len(in.Rates), "exchange rate")))
		return nil
	})
	if err != nil {
		return ManageMoneyOut{}, err
	}
	out.Summary, out.Failed = w.summary, failed
	out.ActionID, out.Undo = actionText(id)
	return out, nil
}

// setRate keeps the person's own rate for two currencies, or takes it away.
func setRate(w *lifeWrite, in RateIn) error {
	from, err := readCurrency(in.From, "")
	if err != nil {
		return err
	}
	to, err := readCurrency(in.To, "")
	switch {
	case err != nil:
		return err
	case from == "" || to == "" || from == to:
		return errors.New("give two different currencies, as USD and MDL")
	case math.IsNaN(in.Rate) || in.Rate < 0 || in.Rate > maxSum:
		return errors.New("a rate is above zero; 0 takes it away")
	}
	life.SetOwnRate(w.Records, from, to, in.Rate)
	return nil
}

// putCategory creates a category, or changes the one c names.
func putCategory(w *lifeWrite, c CategoryIn) (key string, err error) {
	m := life.ReadMoney(w.Records, nil)
	name := ""
	if c.Name != "" || strings.TrimSpace(c.Category) == "" {
		if name, err = oneLine("its name", c.Name, 40); err != nil {
			return "", err
		}
	}
	colour := ""
	if c.Color != "" {
		if colour, err = choice("color", c.Color, "", life.ColourNames...); err != nil {
			return "", err
		}
		colour = life.ColourOf(colour)
	}
	picture := strings.TrimSpace(c.Picture)
	if len(picture) > 40 || strings.ContainsFunc(picture, func(r rune) bool { return r < 0x80 && r != '#' && r != '*' && (r < '0' || r > '9') }) {
		return "", errors.New("its picture is one emoji")
	}
	defer func() {
		if err == nil {
			err = placeCategory(w, key, c)
		}
	}()
	if strings.TrimSpace(c.Category) != "" {
		if key, err = categoryOf(m, c.Category); err != nil {
			return "", err
		}
		switch {
		case c.Limit != 0:
			return "", errors.New("its limit is set in limits")
		case name == "" && picture == "" && colour == "" && c.Before == "" && c.After == "":
			return "", errors.New("nothing to change: give a name, picture, color, before or after")
		}
	}
	for _, b := range m.Budgets {
		if b.Key != key && strings.EqualFold(b.Name, name) {
			return "", fmt.Errorf("a category called “%s” is there already", clip(name))
		}
	}
	if key != "" {
		if name != "" {
			life.RenameCategory(w.Records, key, name)
		}
		if picture != "" || colour != "" {
			life.DressCategory(w.Records, key, picture, colour)
		}
		return key, nil
	}
	if picture == "" {
		picture = "🏷️"
	}
	key = newKey()
	life.AddCategory(w.Records, key, name, picture, c.Limit, w.today[:7])
	if colour != "" {
		life.DressCategory(w.Records, key, "", colour)
	}
	return key, nil
}

// placeCategory puts the category key before or after the one c names.
func placeCategory(w *lifeWrite, key string, c CategoryIn) error {
	arg, after, err := beside(c.Before, c.After)
	if err != nil || arg == "" {
		return err
	}
	target, err := categoryOf(life.ReadMoney(w.Records, nil), arg)
	if err != nil {
		return err
	}
	if target == key {
		return errors.New("it cannot stand beside itself")
	}
	life.PlaceCategory(w.Records, key, target, after)
	return nil
}

func readAccountName(m life.Money, s, except string) (string, error) {
	if cleanText(s) == "" {
		return "", nil
	}
	name, err := oneLine("its name", s, 60)
	if err != nil {
		return "", err
	}
	for _, a := range m.Open() {
		if a.Key != except && strings.EqualFold(accountName(a), name) {
			return "", fmt.Errorf("an account called “%s” is there already", clip(name))
		}
	}
	return name, nil
}

func readCurrency(s, def string) (string, error) {
	cur := strings.ToUpper(strings.TrimSpace(s))
	switch {
	case cur == "":
		return def, nil
	case !life.IsCurrency(cur):
		return "", fmt.Errorf("todopia does not know the currency “%s”", clip(s))
	}
	return cur, nil
}

// createAccount opens an account with its first check: one change, as the page's form.
func createAccount(w *lifeWrite, market map[string]float64, in NewAccount) (string, error) {
	m := life.ReadMoney(w.Records, market)
	kind, err := choice("kind", in.Kind, "", life.Kinds...)
	if err != nil {
		return "", err
	}
	if kind == "" {
		return "", errors.New("it needs a kind: cash, card, savings or invest")
	}
	name, err := readAccountName(m, in.Name, "")
	if err != nil {
		return "", err
	}
	currency, err := readCurrency(in.Currency, m.Main)
	if err != nil {
		return "", err
	}
	if math.IsNaN(in.Balance) || math.Abs(in.Balance) > maxSum {
		return "", errors.New("its balance is no sensible sum")
	}
	aside := life.BeginsAside(kind)
	if in.SetAside != nil {
		aside = *in.SetAside
	}
	key := newKey()
	o := life.Object{}
	o.Set("name", name)
	o.Set("kind", kind)
	o.Set("currency", currency)
	o.Set("aside", aside)
	o.Set("_o", w.Append(life.Accounts))
	w.Put(life.Accounts, key, o)

	check := life.Object{}
	check.Set("kind", life.Check)
	check.Set("account", key)
	check.Set("sum", life.Cents(in.Balance))
	check.Set("date", w.today)
	check.Set("at", w.at)
	if rate, ok := m.Rates.Of(currency, m.Main); ok {
		check.Set("rate", rate)
	}
	check.Set("_o", w.Append(life.Moves))
	w.Put(life.Moves, newKey(), check)
	return key, nil
}

func changeAccount(w *lifeWrite, market map[string]float64, p AccountPatch) (string, error) {
	m := life.ReadMoney(w.Records, market)
	among := m.Open()
	if p.Reopen {
		among = slices.DeleteFunc(slices.Clone(m.Accounts), life.Account.Open)
	}
	a, err := accountOf(among, p.Account)
	if err != nil {
		if p.Reopen {
			return "", fmt.Errorf("no closed account is called “%s” (get_money lists the closed ones)", clip(p.Account))
		}
		return "", err
	}
	if p.Name == nil && p.Kind == "" && p.Currency == "" && p.SetAside == nil && !p.Reopen && p.Before == "" && p.After == "" {
		return "", errors.New("nothing to change: give a field besides the account")
	}
	o := w.Get(life.Accounts, a.Key).Clone()
	if p.Reopen {
		if p.Name == nil {
			if _, err := readAccountName(m, a.Name, a.Key); err != nil {
				return "", fmt.Errorf("%w: give it another name too", err)
			}
		}
		delete(o, "closed")
	}
	if p.Name != nil {
		name, err := readAccountName(m, *p.Name, a.Key)
		if err != nil {
			return "", err
		}
		o.Set("name", name)
	}
	kind, err := choice("kind", p.Kind, a.Kind, life.Kinds...)
	if err != nil {
		return "", err
	}
	o.Set("kind", kind)
	if p.SetAside != nil {
		o.Set("aside", *p.SetAside)
	}
	currency, err := readCurrency(p.Currency, a.Currency)
	if err != nil {
		return "", err
	}
	if currency != a.Currency {
		for _, now := range m.Now(w.today) {
			if now.Key == a.Key && slices.ContainsFunc(now.Lines, func(l life.Line) bool { return l.Kind != life.Opening }) {
				return "", errors.New("its currency can only change while nothing but its first balance is written down: the sums would change their meaning")
			}
		}
		o.Set("currency", currency)
		for _, v := range m.Moves {
			if v.Kind != life.Check || v.Account != a.Key {
				continue
			}
			check := w.Get(life.Moves, v.Key).Clone()
			delete(check, "rate")
			if rate, ok := m.Rates.Of(currency, m.Main); ok {
				check.Set("rate", rate)
			}
			w.Put(life.Moves, v.Key, check)
		}
	}
	w.Put(life.Accounts, a.Key, o)
	return a.Key, placeLife(w.Records, life.Accounts, a.Key, p.Before, p.After, func(arg string) (string, error) {
		beside, err := accountOf(life.ReadMoney(w.Records, market).Open(), arg)
		return beside.Key, err
	})
}

// changeEntry mends a line of money. An expense keeps the rate it was written down by, a check the one of its moment.
func changeEntry(w *lifeWrite, m life.Money, p EntryPatch) error {
	id := strings.TrimSpace(p.ID)
	if p.Date == "" && p.Name == nil && p.Category == "" && p.Amount == nil && p.Received == nil && p.Account == "" {
		return errors.New("nothing to change: give a field besides the id")
	}
	collection := life.Spends
	o := w.Get(collection, id)
	if o == nil {
		collection = life.Moves
		if o = w.Get(collection, id); o == nil {
			return fmt.Errorf("no entry has the id “%s” (get_money shows them)", clip(id))
		}
	}
	o = o.Clone()
	n := slices.IndexFunc(m.Spends, func(s life.Spend) bool { return s.Key == id })
	if collection == life.Moves {
		v := slices.IndexFunc(m.Moves, func(v life.Move) bool { return v.Key == id })
		switch {
		case v < 0:
			return errors.New("it cannot be read; take it away and write it down again")
		case p.Category != "":
			return errors.New("only an expense has a category")
		case m.Moves[v].Kind != life.Income && (p.Name != nil || p.Account != ""):
			return errors.New("a transfer or a check has only a date and sums to mend; for other accounts take it away with remove_life_items and write it down again")
		case m.Moves[v].Kind != life.Transfer && p.Received != nil:
			return errors.New("only a transfer has received")
		}
		if done, err := changeSums(w, m, m.Moves[v], o, p); done || err != nil {
			return err
		}
	} else if n < 0 {
		return errors.New("it cannot be read; take it away and write it down again")
	} else if p.Received != nil {
		return errors.New("only a transfer has received")
	}
	if p.Account != "" {
		if err := changePayer(m, o, collection, n, &p); err != nil {
			return err
		}
	}
	if p.Date != "" {
		day, err := lifeDay(p.Date, "")
		if err != nil {
			return err
		}
		o.Set("date", day)
	}
	if p.Name != nil {
		name := ""
		if cleanText(*p.Name) != "" {
			var err error
			if name, err = oneLine("its name", *p.Name, 120); err != nil {
				return err
			}
		}
		o.Set("name", name)
	}
	if p.Category != "" {
		category, err := categoryOf(m, p.Category)
		if err != nil {
			return err
		}
		// A name we gave follows the category.
		if s := m.Spends[n]; p.Name == nil && s.Name == categoryName(m, s.Category) {
			o.Set("name", categoryName(m, category))
		}
		o.Set("cat", category)
	}
	if p.Amount != nil {
		amount := life.Cents(*p.Amount)
		if !(amount > 0) || amount > maxSum {
			return errors.New("its amount must be above zero")
		}
		switch {
		case collection == life.Moves:
			o.Set("amt", amount)
		case p.Account != "": // changePayer wrote it
		case m.Spends[n].Account == "" || currencyOf(m, m.Spends[n].Account) == "":
			o.Set("amt", amount)
			if m.Spends[n].Own != 0 && m.Spends[n].Amount != 0 { // its account is gone: it is shown in the main currency
				o.Set("own", life.Cents(m.Spends[n].Own*amount/m.Spends[n].Amount))
			}
		default:
			s := m.Spends[n]
			rate, ok := 0.0, s.Own > 0 && s.Amount > 0
			if ok {
				rate = s.Amount / s.Own
			} else if rate, ok = m.Rates.Of(currencyOf(m, s.Account), m.Main); !ok {
				return errors.New("todopia knows no exchange rate for it: take it away and write it down again")
			}
			o.Set("own", amount)
			o.Set("amt", life.InCoins(amount*rate, m.Main))
		}
	}
	w.Put(collection, id, o)
	return nil
}

// changeSums mends a transfer's or a check's date and sums (TransferForm.svelte); done is false for income, which goes on as an
// expense does.
func changeSums(w *lifeWrite, m life.Money, v life.Move, o life.Object, p EntryPatch) (done bool, err error) {
	if v.Kind == life.Income {
		return false, nil
	}
	day, err := lifeDay(p.Date, v.Date)
	if err != nil {
		return true, err
	}
	o.Set("date", day)
	for field, sum := range map[string]*float64{"amount": p.Amount, "received": p.Received} {
		if sum == nil {
			continue
		}
		amount := life.Cents(*sum)
		switch {
		case math.IsNaN(amount) || math.Abs(amount) > maxSum || (v.Kind == life.Transfer && amount <= 0):
			return true, fmt.Errorf("its %s is no sensible sum", field)
		case v.Kind == life.Check:
			o.Set("sum", amount)
		case field == "amount":
			if o.Set("out", amount); p.Received == nil { // between accounts of one currency what left is what came
				if currencyOf(m, v.Account) != currencyOf(m, v.To) {
					return true, errors.New("its accounts have different currencies: give received too")
				}
				o.Set("in", amount)
			}
		default:
			o.Set("in", amount)
		}
	}
	w.Put(life.Moves, v.Key, o)
	return true, nil
}

// changePayer moves an expense or income to another account (ExpenseForm.svelte). The sum stays in the new one's currency, so
// with another currency it has to be given; what an expense was worth in the main one is worked out again.
func changePayer(m life.Money, o life.Object, collection string, n int, p *EntryPatch) error {
	a, err := accountOf(m.Open(), p.Account)
	if err != nil {
		return err
	}
	was := o.Text("account", "")
	same := currencyOf(m, was) == a.Currency
	if was == "" { // paid from no account: it is in the main currency
		same = a.Currency == m.Main
	}
	if !same && p.Amount == nil {
		return fmt.Errorf("that account is in %s: give amount in it", a.Currency)
	}
	o.Set("account", a.Key)
	if collection == life.Moves {
		return nil
	}
	s := m.Spends[n]
	own := s.Own
	if was == "" {
		own = s.Amount
	}
	if p.Amount == nil {
		o.Set("own", own)
		return nil
	}
	rate, ok := m.Rates.Of(a.Currency, m.Main)
	if same && own > 0 && s.Amount > 0 {
		rate, ok = s.Amount/own, true
	}
	if !ok {
		return errors.New("todopia knows no exchange rate for it: give the person's own in rates, or write it down again with main_amount")
	}
	o.Set("own", life.Cents(*p.Amount))
	o.Set("amt", life.InCoins(*p.Amount*rate, m.Main))
	return nil
}
