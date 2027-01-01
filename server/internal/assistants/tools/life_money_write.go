package tools

import (
	"context"
	"errors"
	"fmt"
	"math"
	"strconv"
	"strings"

	"github.com/modelcontextprotocol/go-sdk/mcp"

	"todopia/server/internal/planner/life"
	"todopia/server/internal/sync/engine"
)

const toolRecordMoney = "record_money"

// MoneyEntry is one line record_money writes down.
type MoneyEntry struct {
	Kind       string   `json:"kind,omitempty" jsonschema:"expense (when absent), income, transfer (between two accounts of the person), or check: this is what was on the account that day."`
	Date       string   `json:"date,omitempty" jsonschema:"YYYY-MM-DD; today when absent."`
	Amount     float64  `json:"amount" jsonschema:"Above zero, without a sign; of a check the balance itself. A refund is income."`
	Currency   string   `json:"currency,omitempty" jsonschema:"Of amount, as EUR; the account's when absent. Another one is converted by today's rate."`
	Account    string   `json:"account,omitempty" jsonschema:"The account it left, came to or was checked: its id or name (get_money). The call's account when absent."`
	ToAccount  string   `json:"to_account,omitempty" jsonschema:"Of a transfer: the account it came to."`
	Received   *float64 `json:"received,omitempty" jsonschema:"Of a transfer between two currencies: what came, in the currency of to_account; by today's rate when absent."`
	Category   string   `json:"category,omitempty" jsonschema:"Of an expense, always: home, food, fun, travel (getting around), style, care, or one of the person's own (get_money lists them)."`
	Name       string   `json:"name,omitempty" jsonschema:"What it was or where: Coffee, Linella. At most 120 characters."`
	MainAmount *float64 `json:"main_amount,omitempty" jsonschema:"The same sum in the person's main currency. Only when a call was refused for want of an exchange rate."`
}

// RecordMoneyIn is record_money's input.
type RecordMoneyIn struct {
	Entries         []MoneyEntry `json:"entries" jsonschema:"1-100, in the order they happened; a balance check goes after the entries it covers."`
	Account         string       `json:"account,omitempty" jsonschema:"The account of every entry that names none: a statement is of one."`
	AllowDuplicates bool         `json:"allow_duplicates,omitempty" jsonschema:"true writes entries down that look written down already. Only when the person said they are not the same."`
	Zone            string       `json:"zone,omitempty" jsonschema:"An IANA time zone (Europe/Berlin) when the person says where they are; theirs when absent."`
	Summary         string       `json:"summary,omitempty" jsonschema:"The change in one line of at most 120 characters, as the person will see it in todopia (Card statement, 1-7 January)."`
}

// CheckOut is what a balance check found.
type CheckOut struct {
	Account  string  `json:"account"`
	Date     string  `json:"date"`
	Balance  float64 `json:"balance"`
	Currency string  `json:"currency"`
	// Difference is signed as in the account's history.
	Difference float64 `json:"difference" jsonschema:"The balance against what was written down since the check before: minus = this much left the account and is written down nowhere (it counts as spending, not written down), plus = this much came unexplained, 0 = everything is written down."`
	First      bool    `json:"first,omitempty" jsonschema:"The account's first check: there is nothing to compare it with."`
}

// RecordMoneyOut is record_money's answer.
type RecordMoneyOut struct {
	ActionID   string       `json:"action_id,omitempty" jsonschema:"The id of this change, which names it to undo it; absent when nothing changed."`
	Summary    string       `json:"summary"`
	Written    int          `json:"written" jsonschema:"How many entries were written down."`
	Spent      float64      `json:"spent" jsonschema:"What the written expenses come to, in currency."`
	Currency   string       `json:"currency" jsonschema:"The person's main currency."`
	Entries    []EntryOut   `json:"entries,omitempty" jsonschema:"The written entries with their ids, when they are at most 10; get_money has them all."`
	Duplicates []string     `json:"duplicates" jsonschema:"Entries that were written down already and so were skipped."`
	LookAlikes []string     `json:"look_alikes" jsonschema:"Entries that were written although the same sum left the same account that day under another name. Ask the person whether they are one and remove the double with remove_life_items."`
	Checks     []CheckOut   `json:"checks"`
	Accounts   []AccountOut `json:"accounts" jsonschema:"The accounts the call touched, as they are now."`
	Failed     []Failure    `json:"failed"`
	Undo       string       `json:"undo,omitempty" jsonschema:"Where the person undoes the change; tell them."`
}

func addRecordMoney(s *mcp.Server, t *toolset) {
	add(s, t, writeTool(toolRecordMoney, "Write down money",
		"Writes down expenses, income, transfers between the person's own accounts and balance checks: one coffee or a page of a bank "+
			"statement, up to 100 entries in a call; send a longer statement in parts, in order, its closing balance last as a check. "+
			"What is written down already (the same account, day, sum and name) is skipped and named, so a statement sent twice does no "+
			"harm. A transfer is neither spending nor income: a statement's line that moves money to another account of the person, or cash "+
			"from a machine, is one. Answers the balances and what each check found not written down. A problem with any entry changes "+
			"nothing and names it. Works while the person lets assistants see Money.", false), t.recordMoney)
}

// entryLine is a MoneyEntry as it will be written.
type entryLine struct {
	kind, date    string
	account, to   life.Account // without a key: none
	sum, in, main float64      // sum in the account's currency, main what an expense was in the main one
	category      string
	name          string
}

// sameLine is what two entries share that are one; without the name, those that look like one.
type sameLine struct {
	kind, date, account, to string
	sum                     float64
	name                    string
}

func plainName(s string) string { return strings.Join(strings.Fields(strings.ToLower(s)), " ") }

func (l entryLine) same() sameLine {
	sum := l.sum
	if l.account.Key == "" {
		sum = l.main
	}
	return sameLine{kind: l.kind, date: l.date, account: l.account.Key, to: l.to.Key, sum: sum, name: plainName(l.name)}
}

func (s sameLine) nameless() sameLine { s.name = ""; return s }

func (t *toolset) recordMoney(ctx context.Context, c Caller, in RecordMoneyIn) (RecordMoneyOut, error) {
	lc, err := t.startLife(ctx, c, toolRecordMoney, in.Summary, in.Zone, doorMoney)
	if err != nil {
		return RecordMoneyOut{}, err
	}
	switch n := len(in.Entries); {
	case n == 0:
		return RecordMoneyOut{}, &refusal{msg: "Give at least one entry to write down."}
	case n > engine.MaxMutations:
		return RecordMoneyOut{}, &refusal{msg: fmt.Sprintf("At most %d entries in one call; this one has %d: send them in parts, in order.", engine.MaxMutations, n)}
	}
	table := t.market(ctx) // before the workspace is locked
	lc.collections, lc.names = moneyCollections, moneyDocs
	var m life.Money
	var out RecordMoneyOut
	w, id, failed, err := t.writeLife(ctx, c, lc, func(w *lifeWrite) (err error) {
		m = life.ReadMoney(w.Records, table.Rates)
		out, err = writeEntries(w, m, in)
		return err
	})
	if err != nil {
		return RecordMoneyOut{}, err
	}
	out.Summary, out.Failed = w.summary, failed
	out.ActionID, out.Undo = actionText(id)
	return out, nil
}

// writeEntries writes a call's entries over what is stored: the duplicates left out, the others in the call's order.
func writeEntries(w *lifeWrite, m life.Money, in RecordMoneyIn) (RecordMoneyOut, error) {
	out := RecordMoneyOut{Currency: m.Main, Duplicates: []string{}, LookAlikes: []string{}, Checks: []CheckOut{}, Accounts: []AccountOut{}}
	lines := make([]entryLine, len(in.Entries))
	for i, e := range in.Entries {
		var err error
		if e.Account == "" {
			e.Account = in.Account
		}
		if lines[i], err = readEntry(m, e, w.today); err != nil {
			return out, itemRefusal(toolRecordMoney, numbered("Entry", i, e.Name), err)
		}
	}
	skip := map[int]bool{}
	// The names of what is there, by everything but the name; what a duplicate was found in is taken out.
	there := map[sameLine][]string{}
	for _, s := range m.Spends {
		k := sameLine{kind: life.Spending, date: s.Date, account: s.Account, sum: life.Cents(s.Own)}
		if s.Account == "" {
			k.sum = life.Cents(s.Amount)
		}
		there[k] = append(there[k], s.Name)
	}
	for _, v := range m.Moves {
		if v.Kind != life.Check {
			k := sameLine{kind: v.Kind, date: v.Date, account: v.Account, to: v.To, sum: life.Cents(v.Sum)}
			there[k] = append(there[k], v.Name)
		}
	}
	if !in.AllowDuplicates {
		for i, l := range lines {
			if l.kind == life.Check {
				continue
			}
			k := l.same()
			for n, name := range there[k.nameless()] {
				if plainName(name) == k.name || l.kind == life.Transfer { // a transfer has no name of its own
					there[k.nameless()] = append(append([]string{}, there[k.nameless()][:n]...), there[k.nameless()][n+1:]...)
					skip[i] = true
					out.Duplicates = append(out.Duplicates, entryText(i, l))
					break
				}
			}
		}
	}

	spendPlace, movePlace := w.Append(life.Spends), w.Append(life.Moves)
	touched := map[string]bool{}
	checks := map[string]bool{} // the new checks' keys
	counts := map[string]int{}
	for i, l := range lines {
		if skip[i] {
			continue
		}
		// In the order of the call, none of them later than now.
		at := w.at - int64(len(lines)-1-i)
		key := newKey()
		o := life.Object{}
		o.Set("date", l.date)
		o.Set("at", at)
		switch l.kind {
		case life.Spending:
			s := life.Spend{Key: key, Date: l.date, Category: l.category, Name: l.name, At: float64(at), Amount: l.main, Account: l.account.Key, Own: l.sum}
			o.Set("cat", s.Category)
			o.Set("name", s.Name)
			o.Set("amt", s.Amount)
			if s.Account != "" {
				o.Set("account", s.Account)
				o.Set("own", s.Own)
			}
			o.Set("_o", spendPlace)
			spendPlace++
			w.Put(life.Spends, key, o)
			m.Spends = append(m.Spends, s)
			out.Spent = life.Cents(out.Spent + s.Amount)
			out.Entries = append(out.Entries, spendOut(m, s))
			if k := l.same().nameless(); len(there[k]) > 0 && !in.AllowDuplicates {
				out.LookAlikes = append(out.LookAlikes, entryText(i, l)+" looks like “"+clip(there[k][0])+"”")
				there[k] = there[k][1:]
			}
		default:
			v := life.Move{Key: key, Date: l.date, Kind: l.kind, At: float64(at), Account: l.account.Key, To: l.to.Key, Sum: l.sum, In: l.in, Name: l.name}
			o.Set("kind", v.Kind)
			switch v.Kind {
			case life.Check:
				if known(m, v) {
					out.Duplicates = append(out.Duplicates, entryText(i, l))
					continue
				}
				v.Rate, _ = m.Rates.Of(l.account.Currency, m.Main)
				o.Set("account", v.Account)
				o.Set("sum", v.Sum)
				if v.Rate > 0 {
					o.Set("rate", v.Rate)
				}
				checks[key] = true
			case life.Income:
				o.Set("account", v.Account)
				o.Set("amt", v.Sum)
				o.Set("name", v.Name)
			case life.Transfer:
				o.Set("from", v.Account)
				o.Set("to", v.To)
				o.Set("out", v.Sum)
				o.Set("in", v.In)
			}
			o.Set("_o", movePlace)
			movePlace++
			w.Put(life.Moves, key, o)
			m.Moves = append(m.Moves, v)
			out.Entries = append(out.Entries, moveOut(m, v))
		}
		touched[l.account.Key], touched[l.to.Key] = true, true
		counts[l.kind]++
		out.Written++
	}
	if out.Written > 10 {
		out.Entries = nil
	}
	out.Duplicates, out.LookAlikes = shortList(out.Duplicates), shortList(out.LookAlikes)
	for _, a := range m.Now(w.today) {
		if !touched[a.Key] {
			continue
		}
		out.Accounts = append(out.Accounts, accountOut(m, a))
		out.Checks = append(out.Checks, checksOut(m, a, checks)...)
	}
	wrote := "wrote down " + strings.ToLower(sentence(did("", counts[life.Spending], "expense"), did("", counts[life.Income], "income line"), did("", counts[life.Transfer], "transfer")))
	if counts[life.Spending]+counts[life.Income]+counts[life.Transfer] == 0 {
		wrote = ""
	}
	w.say(sentence(wrote, did("checked", counts[life.Check], "balance")))
	return out, nil
}

// shortList keeps an answer short: twenty of a list and how many more there are.
func shortList(list []string) []string {
	const most = 20
	if len(list) <= most+1 {
		return list
	}
	return append(list[:most:most], fmt.Sprintf("and %d more", len(list)-most))
}

// known reports whether a check would change nothing: the same sum was checked that day and nothing of that day was
// written down since.
func known(m life.Money, check life.Move) bool {
	for _, v := range m.Moves {
		if v.Kind != life.Check || v.Account != check.Account || v.Date != check.Date || life.Cents(v.Sum) != check.Sum {
			continue
		}
		later := false
		for _, s := range m.Spends {
			later = later || (s.Account == v.Account && s.Date == v.Date && s.At > v.At)
		}
		for _, o := range m.Moves {
			later = later || ((o.Account == v.Account || o.To == v.Account) && o.Date == v.Date && o.At > v.At)
		}
		if !later {
			return true
		}
	}
	return false
}

// checksOut is what each new check of an account found.
func checksOut(m life.Money, a life.AccountNow, checks map[string]bool) []CheckOut {
	found := map[string]life.Line{}
	for _, l := range a.Lines {
		for _, key := range l.Checks {
			found[key] = l
		}
	}
	var out []CheckOut
	for _, v := range m.Moves {
		if v.Account == a.Key && checks[v.Key] {
			o := CheckOut{Account: accountName(a.Account), Date: v.Date, Balance: v.Sum, Currency: a.Currency}
			if l, ok := found[v.Key]; ok {
				o.First = l.Kind == life.Opening
				if !o.First {
					o.Difference = l.Amount
				}
			}
			out = append(out, o)
		}
	}
	return out
}

func entryText(i int, l entryLine) string {
	sum := l.sum
	if l.account.Key == "" {
		sum = l.main
	}
	return strings.TrimSpace(fmt.Sprintf("%s, %s, %s %s", numbered("Entry", i, l.name), l.date, strconv.FormatFloat(sum, 'f', -1, 64), l.account.Currency))
}

// maxSum keeps a slip of a statement's reader (an account number for a sum) out of the person's months.
const maxSum = 1e12

func readEntry(m life.Money, e MoneyEntry, today string) (l entryLine, err error) {
	if l.kind, err = choice("kind", e.Kind, life.Spending, life.Spending, life.Income, life.Transfer, life.Check); err != nil {
		return l, err
	}
	if l.date, err = lifeDay(e.Date, today); err != nil {
		return l, err
	}
	if n := life.DaysBetween(today, l.date); n > 366 || n < -36600 {
		return l, errors.New("its date is too far from today")
	}
	if math.IsNaN(e.Amount) || math.Abs(e.Amount) > maxSum {
		return l, errors.New("its amount is no sensible sum")
	}
	amount := life.Cents(e.Amount)
	if amount <= 0 && l.kind != life.Check {
		return l, errors.New("its amount must be above zero; what came back to the person is income")
	}
	if cleanText(e.Name) != "" {
		if l.name, err = oneLine("its name", e.Name, 120); err != nil {
			return l, err
		}
	}
	currency := strings.ToUpper(strings.TrimSpace(e.Currency))
	if currency != "" && !life.IsCurrency(currency) {
		return l, fmt.Errorf("todopia does not know the currency “%s”", clip(e.Currency))
	}
	if l.account, err = accountFor(m, e.Account, currency, l.kind); err != nil {
		return l, err
	}
	own := l.account.Currency
	if own == "" {
		own = m.Main
	}
	if currency == "" {
		currency = own
	}
	l.sum = amount
	if currency != own {
		if l.kind == life.Check || l.kind == life.Transfer {
			return l, fmt.Errorf("give its amount in %s, the currency of %s", own, accountName(l.account))
		}
		rate, ok := m.Rates.Of(currency, own)
		if !ok {
			return l, fmt.Errorf("todopia knows no exchange rate between %s and %s: give the amount in %s", currency, own, own)
		}
		l.sum = life.InCoins(amount*rate, own)
	}
	switch l.kind {
	case life.Spending:
		if l.category, err = categoryOf(m, e.Category); err != nil {
			return l, err
		}
		if l.name == "" {
			l.name = categoryName(m, l.category)
		}
		rate, ok := m.Rates.Of(currency, m.Main)
		switch {
		case e.MainAmount != nil:
			if l.main = life.Cents(*e.MainAmount); !(l.main > 0) || l.main > maxSum {
				return l, errors.New("its main_amount must be above zero")
			}
		case !ok:
			return l, fmt.Errorf("todopia knows no exchange rate between %s and %s, the person's main currency: ask them what it was in %s and give it as main_amount", currency, m.Main, m.Main)
		default:
			l.main = life.InCoins(amount*rate, m.Main)
		}
	case life.Transfer:
		if strings.TrimSpace(e.ToAccount) == "" {
			return l, errors.New("a transfer needs to_account, another account of the person")
		}
		if l.to, err = accountOf(m.Open(), e.ToAccount); err != nil {
			return l, err
		}
		if l.to.Key == l.account.Key {
			return l, errors.New("a transfer is between two different accounts")
		}
		switch rate, ok := m.Rates.Of(own, l.to.Currency); {
		case e.Received != nil:
			if l.in = life.Cents(*e.Received); !(l.in > 0) || l.in > maxSum {
				return l, errors.New("what was received must be above zero")
			}
		case !ok:
			return l, fmt.Errorf("todopia knows no exchange rate between %s and %s: give what came as received", own, l.to.Currency)
		default:
			l.in = life.InCoins(l.sum*rate, l.to.Currency)
		}
	}
	return l, nil
}

// accountFor is the account of an entry: the one it names; else the only one there is, or the only one at hand in the
// entry's currency. An expense of a person without accounts has none.
func accountFor(m life.Money, arg, currency, kind string) (life.Account, error) {
	if strings.TrimSpace(arg) != "" {
		return accountOf(m.Open(), arg)
	}
	open := m.Open()
	switch len(open) {
	case 0:
		if kind == life.Spending {
			return life.Account{}, nil
		}
		return life.Account{}, errors.New("the person has no accounts yet: create one with manage_money first")
	case 1:
		return open[0], nil
	}
	var of []life.Account
	names := make([]string, len(open))
	for i, a := range open {
		names[i] = accountName(a) + " (" + a.Currency + ")"
		if currency != "" && a.Currency == currency && !a.Aside {
			of = append(of, a)
		}
	}
	if len(of) == 1 {
		return of[0], nil
	}
	return life.Account{}, fmt.Errorf("say which account it is: %s", strings.Join(names, ", "))
}
