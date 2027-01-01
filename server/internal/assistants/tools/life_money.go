package tools

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"maps"
	"math"
	"slices"
	"strings"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"

	"todopia/server/internal/planner/life"
	"todopia/server/internal/platform/rates"
)

const toolGetMoney = "get_money"

// Rates is the source of the day's exchange rates (platform/rates' Client).
type Rates interface {
	Latest(ctx context.Context) (rates.Table, error)
}

// ratesWait is how long a call waits for the first rates of the day; without them sums of other currencies are refused,
// never guessed.
const ratesWait = 4 * time.Second

// market is the day's rates; none when there is no source or it does not answer (which it logs itself).
func (t *toolset) market(ctx context.Context) rates.Table {
	if t.d.Rates == nil {
		return rates.Table{}
	}
	ctx, cancel := context.WithTimeout(ctx, ratesWait)
	defer cancel()
	table, err := t.d.Rates.Latest(ctx)
	if err != nil {
		return rates.Table{}
	}
	return table
}

// What the money tools read.
var (
	moneyCollections = []string{life.Accounts, life.Moves, life.Spends, life.Budgets}
	moneyDocs        = []string{"doc/settings", "doc/rates"}
)

// AccountOut is an account as the tools answer it.
type AccountOut struct {
	ID       string   `json:"id"`
	Name     string   `json:"name"`
	Kind     string   `json:"kind" jsonschema:"cash, card, savings or invest."`
	Currency string   `json:"currency"`
	SetAside bool     `json:"set_aside" jsonschema:"Not for spending: it is not in on_hand."`
	Balance  *float64 `json:"balance,omitempty" jsonschema:"What is there now, in its currency: the last balance check and what was written down since."`
	InMain   *float64 `json:"in_main,omitempty" jsonschema:"The same in the main currency, when it is another one."`
	Checked  string   `json:"checked,omitempty" jsonschema:"The day of the last balance check."`
}

// EntryOut is one line of money.
type EntryOut struct {
	ID        string   `json:"id,omitempty" jsonschema:"Absent for what a balance check found missing: nobody wrote it down."`
	Kind      string   `json:"kind" jsonschema:"expense, income, transfer, check (a balance that was counted) or not_written_down (what a check found missing)."`
	Date      string   `json:"date"`
	Name      string   `json:"name,omitempty"`
	Category  string   `json:"category,omitempty"`
	Amount    float64  `json:"amount" jsonschema:"In currency; of a check the balance."`
	Currency  string   `json:"currency"`
	InMain    *float64 `json:"in_main,omitempty" jsonschema:"An expense in the main currency, by the rate of the day it was written down."`
	Account   string   `json:"account,omitempty"`
	ToAccount string   `json:"to_account,omitempty"`
	Received  *float64 `json:"received,omitempty" jsonschema:"What a transfer brought to the other account, in its currency."`
}

// CategoryOut is what a category cost.
type CategoryOut struct {
	ID    string  `json:"id"`
	Name  string  `json:"name"`
	Spent float64 `json:"spent"`
	Limit float64 `json:"limit,omitempty" jsonschema:"The person's limit in that month."`
}

// MonthOut is what a month cost.
type MonthOut struct {
	Month string  `json:"month"`
	Spent float64 `json:"spent"`
}

// SumOut is a sum of one currency.
type SumOut struct {
	Currency string  `json:"currency"`
	Amount   float64 `json:"amount"`
}

// GetMoneyIn is get_money's input.
type GetMoneyIn struct {
	Month    string `json:"month,omitempty" jsonschema:"YYYY-MM; this month when neither it nor from is given."`
	From     string `json:"from,omitempty" jsonschema:"The first day of another period, YYYY-MM-DD."`
	To       string `json:"to,omitempty" jsonschema:"Its last day; today when absent."`
	Text     string `json:"text,omitempty" jsonschema:"Only entries with this in their name, in any case."`
	Category string `json:"category,omitempty" jsonschema:"Only expenses of this category: its id or name."`
	Account  string `json:"account,omitempty" jsonschema:"Only entries of this account: its id or name."`
	Kind     string `json:"kind,omitempty" jsonschema:"Only expense, income, transfer or check."`
	Page     int    `json:"page,omitempty" jsonschema:"From 1."`
	Limit    int    `json:"limit,omitempty" jsonschema:"How many entries a page has, 1-100; 30 when absent. The totals count all of them."`
	Zone     string `json:"zone,omitempty" jsonschema:"An IANA time zone (Europe/Berlin) when the person says where they are; theirs when absent."`
}

// GetMoneyOut is get_money's answer.
type GetMoneyOut struct {
	Today      string       `json:"today"`
	Zone       string       `json:"zone"`
	ZoneNote   string       `json:"zone_note,omitempty"`
	Currency   string       `json:"currency" jsonschema:"The person's main currency: every total is in it."`
	Accounts   []AccountOut `json:"accounts"`
	Total      *float64     `json:"total,omitempty" jsonschema:"Everything the person has: all accounts together, as the Money page shows it."`
	OnHand     *float64     `json:"on_hand,omitempty" jsonschema:"The accounts for spending together."`
	SetAside   *float64     `json:"set_aside,omitempty" jsonschema:"All accounts set aside together."`
	NotCounted []string     `json:"not_counted,omitempty" jsonschema:"Accounts in none of the sums: no balance or no exchange rate is known. Say so."`
	Closed     []string     `json:"closed_accounts,omitempty" jsonschema:"The names of accounts that were closed: manage_money opens one again."`
	OwnRates   []RateIn     `json:"own_rates,omitempty" jsonschema:"Exchange rates the person set themselves; they go before the day's."`
	RatesOf    string       `json:"rates_of,omitempty" jsonschema:"The day the exchange rates are of."`

	From        string        `json:"from" jsonschema:"The period of everything below."`
	To          string        `json:"to"`
	Spent       float64       `json:"spent" jsonschema:"What the matching expenses cost, not_written_down included. Transfers and income are not in it."`
	NotWritten  float64       `json:"not_written_down,omitempty" jsonschema:"The part of spent that balance checks found missing and nobody wrote down."`
	Categories  []CategoryOut `json:"categories" jsonschema:"The same by category, the dearest first. Without a filter every category an expense can have is here."`
	Months      []MonthOut    `json:"months,omitempty" jsonschema:"The same by month, for a period of several."`
	Income      []SumOut      `json:"income" jsonschema:"What came in, by currency."`
	MonthLimit  float64       `json:"month_limit,omitempty" jsonschema:"What the person wanted to spend in that month in all."`
	CanSpend    *float64      `json:"can_spend,omitempty" jsonschema:"What is left of it this month; negative when over it."`
	CanSpendDay *float64      `json:"can_spend_a_day,omitempty"`

	Entries  []EntryOut `json:"entries" jsonschema:"The matching entries, newest first."`
	Count    int        `json:"count" jsonschema:"How many match in all."`
	NextPage int        `json:"next_page,omitempty"`
}

func addGetMoney(s *mcp.Server, t *toolset) {
	add(s, t, readTool(toolGetMoney, "Money",
		"The person's accounts with what is on them now, and a period's spending and income with the totals already worked out: by "+
			"category, by month, for one shop (text), one category or one account. Answers questions such as how much went to food in "+
			"December without adding anything up. Works while the person lets assistants see Money. Never advise on where to invest."), t.getMoney)
}

func (t *toolset) getMoney(ctx context.Context, c Caller, in GetMoneyIn) (GetMoneyOut, error) {
	v, err := t.openLife(ctx, c, in.Zone, doorMoney)
	if err != nil {
		return GetMoneyOut{}, fmt.Errorf("%s: %w", toolGetMoney, err)
	}
	from, to, err := moneyPeriod(in, v.today)
	if err != nil {
		return GetMoneyOut{}, &refusal{msg: upperFirst(err.Error()) + "."}
	}
	table := t.market(ctx)
	r, err := lifeRecords(ctx, t.q, c, moneyCollections, moneyDocs)
	if err != nil {
		return GetMoneyOut{}, fmt.Errorf("%s: %w", toolGetMoney, err)
	}
	m := life.ReadMoney(r, table.Rates)
	match, err := readMoneyFilter(m, in)
	if err != nil {
		return GetMoneyOut{}, &refusal{msg: upperFirst(err.Error()) + "."}
	}
	now := m.Now(v.today)
	out := GetMoneyOut{Today: v.today, Zone: v.zone.Name, ZoneNote: v.zone.Note, Currency: m.Main, From: from, To: to,
		Accounts: []AccountOut{}, Categories: []CategoryOut{}, Income: []SumOut{}, MonthLimit: limitOf(m, from, to, v.today), Entries: []EntryOut{}}
	for _, a := range m.Accounts {
		if !a.Open() {
			out.Closed = append(out.Closed, accountName(a))
		}
	}
	for _, pair := range slices.Sorted(maps.Keys(m.Rates.Own)) {
		out.OwnRates = append(out.OwnRates, RateIn{From: pair[:3], To: pair[4:], Rate: m.Rates.Own[pair]})
	}
	out.accounts(m, slices.DeleteFunc(slices.Clone(now), func(a life.AccountNow) bool { return !a.Open() }), table.Date)

	type dated struct {
		at  float64
		key string
		out EntryOut
	}
	var entries []dated
	var spends, missing []life.Spend
	inside := func(day string) bool { return day >= from && day <= to }
	for _, s := range m.Spends {
		if inside(s.Date) && match.spend(s) {
			spends = append(spends, s)
			entries = append(entries, dated{s.At, s.Key, spendOut(m, s)})
		}
	}
	for _, s := range m.NotWritten(now) {
		if inside(s.Date) && match.spend(s) {
			missing = append(missing, s)
			e := spendOut(m, s)
			e.ID, e.Kind, e.Name, e.Category = "", "not_written_down", "", ""
			entries = append(entries, dated{s.At, s.Key, e})
		}
	}
	income := map[string]float64{}
	for _, v := range m.Moves {
		if inside(v.Date) && match.move(v) {
			e := moveOut(m, v)
			if e.Currency == "" { // of accounts that are gone: nobody's
				continue
			}
			if v.Kind == life.Income {
				income[e.Currency] = life.Cents(income[e.Currency] + v.Sum)
			}
			entries = append(entries, dated{v.At, v.Key, e})
		}
	}
	slices.SortFunc(entries, func(a, b dated) int {
		switch {
		case a.out.Date != b.out.Date:
			return strings.Compare(b.out.Date, a.out.Date)
		case a.at != b.at:
			return int(math.Copysign(1, b.at-a.at))
		}
		return strings.Compare(b.key, a.key)
	})

	all := append(slices.Clone(spends), missing...)
	out.Spent, out.NotWritten = life.Total(all), life.Total(missing)
	out.Categories = categoriesOut(m, all, from, to, v.today)
	if match.any() {
		out.Categories = slices.DeleteFunc(out.Categories, func(c CategoryOut) bool { return c.Spent == 0 })
	}
	out.Months = monthsOut(all, from, to)
	for _, cur := range slices.Sorted(maps.Keys(income)) {
		out.Income = append(out.Income, SumOut{Currency: cur, Amount: income[cur]})
	}
	if month := v.today[:7]; out.MonthLimit > 0 && !match.any() && from == month+"-01" && to[:7] == month {
		left := life.Cents(out.MonthLimit - out.Spent)
		out.CanSpend = &left
		if perDay := life.PerDay(left, month, v.today); perDay > 0 {
			out.CanSpendDay = &perDay
		}
	}
	limit := in.Limit
	if limit == 0 {
		limit = 30
	}
	a, b, next, err := pageOf(len(entries), in.Page, min(100, max(1, limit)))
	if err != nil {
		return GetMoneyOut{}, err
	}
	for _, e := range entries[a:b] {
		out.Entries = append(out.Entries, e.out)
	}
	out.Count, out.NextPage = len(entries), next
	return out, nil
}

// limitOf is what the period's month is measured against; a period of several months has the limit of now.
func limitOf(m life.Money, from, to, today string) float64 {
	if from[:7] != to[:7] {
		from = today
	}
	return m.Limit(from[:7], today[:7])
}

// accounts writes the accounts that are open and their sums.
func (out *GetMoneyOut) accounts(m life.Money, now []life.AccountNow, ratesOf string) {
	var hand, aside []life.AccountNow
	for _, a := range now {
		out.Accounts = append(out.Accounts, accountOut(m, a))
		if a.Currency != m.Main {
			out.RatesOf = ratesOf
		}
		if a.Aside {
			aside = append(aside, a)
		} else {
			hand = append(hand, a)
		}
	}
	for _, p := range []struct {
		accounts []life.AccountNow
		to       **float64
	}{{now, &out.Total}, {hand, &out.OnHand}, {aside, &out.SetAside}} {
		if sum, _, ok := m.Pile(p.accounts); ok && len(p.accounts) > 0 {
			*p.to = &sum
		}
	}
	_, uncounted, _ := m.Pile(now)
	for _, a := range uncounted {
		out.NotCounted = append(out.NotCounted, accountName(a.Account))
	}
}

// moneyPeriod reads the period of a call, both ends included.
func moneyPeriod(in GetMoneyIn, today string) (from, to string, err error) {
	month := strings.TrimSpace(in.Month)
	if month != "" {
		if in.From != "" || in.To != "" {
			return "", "", errors.New("give a month or from and to, not both")
		}
		if !life.IsDay(month + "-01") {
			return "", "", errors.New("month is YYYY-MM, as 2026-12")
		}
	} else if strings.TrimSpace(in.From) == "" {
		if in.To != "" {
			return "", "", errors.New("to needs a from")
		}
		month = today[:7]
	}
	if month != "" {
		return month + "-01", life.AddDays(month+"-01", life.MonthDays(month)-1), nil
	}
	if from, err = lifeDay(in.From, ""); err != nil {
		return "", "", err
	}
	if to, err = lifeDay(in.To, max(today, from)); err != nil {
		return "", "", err
	}
	switch n := life.DaysBetween(from, to); {
	case n < 0:
		return "", "", errors.New("to is before from")
	case n > 3700:
		return "", "", errors.New("a period is at most ten years")
	}
	return from, to, nil
}

// moneyFilter is which entries a call asks for.
type moneyFilter struct{ text, category, account, kind string }

func (f moneyFilter) any() bool { return f != moneyFilter{} }

func readMoneyFilter(m life.Money, in GetMoneyIn) (f moneyFilter, err error) {
	f.text = strings.ToLower(strings.TrimSpace(in.Text))
	if f.kind, err = choice("kind", in.Kind, "", life.Spending, life.Income, life.Transfer, life.Check); err != nil {
		return f, err
	}
	if in.Category != "" {
		if s := strings.ReplaceAll(strings.ToLower(strings.TrimSpace(in.Category)), "_", " "); s == life.Unwritten || s == "not written down" {
			f.category = life.Unwritten
		} else if f.category, err = categoryOf(m, in.Category); err != nil {
			return f, err
		}
	}
	if in.Account != "" {
		a, err := accountOf(m.Accounts, in.Account) // a closed one's past can be read, too
		if err != nil {
			return f, err
		}
		f.account = a.Key
	}
	return f, nil
}

func (f moneyFilter) spend(s life.Spend) bool {
	return (f.kind == "" || f.kind == life.Spending) && (f.category == "" || f.category == s.Category) && (f.account == "" || f.account == s.Account) &&
		(f.text == "" || (s.Category != life.Unwritten && strings.Contains(strings.ToLower(s.Name), f.text)))
}

func (f moneyFilter) move(m life.Move) bool {
	return f.category == "" && (f.kind == "" || f.kind == m.Kind) && (f.account == "" || f.account == m.Account || f.account == m.To) &&
		(f.text == "" || strings.Contains(strings.ToLower(m.Name), f.text))
}

// categoryOf is the key of the category arg names; an unknown one is answered with those there are.
func categoryOf(m life.Money, arg string) (string, error) {
	n, err := pick("category", toolGetMoney, arg, len(m.Budgets), func(i int) (string, string) { return m.Budgets[i].Key, m.Budgets[i].Name })
	if err != nil {
		for _, b := range m.Budgets { // the id in another case
			if strings.EqualFold(b.Key, strings.TrimSpace(arg)) {
				return b.Key, nil
			}
		}
		names := make([]string, len(m.Budgets))
		for i, b := range m.Budgets {
			names[i] = b.Key
			if !strings.EqualFold(b.Key, b.Name) {
				names[i] += " (" + b.Name + ")"
			}
		}
		if strings.TrimSpace(arg) == "" {
			return "", fmt.Errorf("an expense needs a category: one of %s", strings.Join(names, ", "))
		}
		return "", fmt.Errorf("there is no category “%s”: give one of %s", clip(arg), strings.Join(names, ", "))
	}
	return m.Budgets[n].Key, nil
}

// categoryName is a category's name, also when it was removed since.
func categoryName(m life.Money, key string) string {
	for _, list := range [][]life.Budget{m.Budgets, m.Gone} {
		for _, b := range list {
			if b.Key == key {
				return b.Name
			}
		}
	}
	return ""
}

// accountName is what an account is called: by its kind while it has no name.
func accountName(a life.Account) string {
	if a.Name != "" {
		return a.Name
	}
	return a.Kind
}

// accountOf is the one of accounts arg names: its id or name, or its kind when it is the only one of it.
func accountOf(accounts []life.Account, arg string) (life.Account, error) {
	n, err := pick("account", toolGetMoney, arg, len(accounts), func(i int) (string, string) { return accounts[i].Key, accountName(accounts[i]) })
	if err == nil {
		return accounts[n], nil
	}
	var of []life.Account
	for _, a := range accounts {
		if strings.EqualFold(a.Kind, strings.TrimSpace(arg)) {
			of = append(of, a)
		}
	}
	if len(of) == 1 {
		return of[0], nil
	}
	return life.Account{}, err
}

func nameOfAccount(m life.Money, key string) string {
	for _, a := range m.Accounts {
		if a.Key == key {
			return accountName(a)
		}
	}
	return ""
}

func currencyOf(m life.Money, key string) string {
	for _, a := range m.Accounts {
		if a.Key == key {
			return a.Currency
		}
	}
	return ""
}

func accountOut(m life.Money, a life.AccountNow) AccountOut {
	o := AccountOut{ID: a.Key, Name: accountName(a.Account), Kind: a.Kind, Currency: a.Currency, SetAside: a.Aside, Checked: a.Checked}
	if a.Checked != "" {
		o.Balance = &a.Balance
		if worth, ok := m.Worth(a); ok && a.Currency != m.Main {
			worth = life.InCoins(worth, m.Main)
			o.InMain = &worth
		}
	}
	return o
}

func spendOut(m life.Money, s life.Spend) EntryOut {
	e := EntryOut{ID: s.Key, Kind: life.Spending, Date: s.Date, Name: s.Name, Category: s.Category, Amount: s.Amount, Currency: m.Main}
	if cur := currencyOf(m, s.Account); cur != "" {
		e.Account = nameOfAccount(m, s.Account)
		if cur != m.Main {
			main := s.Amount
			e.Amount, e.Currency, e.InMain = s.Own, cur, &main
		}
	}
	return e
}

func moveOut(m life.Money, v life.Move) EntryOut {
	e := EntryOut{ID: v.Key, Kind: v.Kind, Date: v.Date, Name: v.Name, Amount: v.Sum, Currency: currencyOf(m, v.Account), Account: nameOfAccount(m, v.Account)}
	if v.Kind == life.Transfer {
		e.ToAccount, e.Received = nameOfAccount(m, v.To), &v.In
		if e.Currency == "" { // the account it left is gone: what arrived is all that can be said
			e.Amount, e.Currency = v.In, currencyOf(m, v.To)
		}
	}
	return e
}

// categoriesOut is what each category cost, and those that cost nothing, so that an expense can be given one.
func categoriesOut(m life.Money, spends []life.Spend, from, to, today string) []CategoryOut {
	by := life.ByCategory(spends)
	out := []CategoryOut{}
	whole := from[:7] == to[:7] // a month's limit says nothing of a year
	for _, b := range m.Budgets {
		o := CategoryOut{ID: b.Key, Name: b.Name, Spent: by[b.Key]}
		if whole {
			o.Limit = b.In(from[:7], today[:7])
		}
		out = append(out, o)
		delete(by, b.Key)
	}
	for _, key := range slices.Sorted(maps.Keys(by)) {
		name := cmp.Or(categoryName(m, key), key, "No category")
		if key == life.Unwritten {
			name = life.NotWrittenName
		}
		out = append(out, CategoryOut{ID: key, Name: name, Spent: by[key]})
	}
	slices.SortStableFunc(out, func(a, b CategoryOut) int {
		if a.Spent == b.Spent {
			return 0
		}
		return int(math.Copysign(1, b.Spent-a.Spent))
	})
	return out
}

func monthsOut(spends []life.Spend, from, to string) []MonthOut {
	if from[:7] == to[:7] {
		return nil
	}
	by := map[string][]life.Spend{}
	for _, s := range spends {
		by[s.Date[:7]] = append(by[s.Date[:7]], s)
	}
	var out []MonthOut
	for month := from[:7]; month <= to[:7]; month = life.AddDays(month+"-01", life.MonthDays(month))[:7] {
		out = append(out, MonthOut{Month: month, Spent: life.Total(by[month])})
	}
	return out
}

func upperFirst(s string) string {
	if s == "" {
		return s
	}
	return strings.ToUpper(s[:1]) + strings.TrimSuffix(s[1:], ".")
}
