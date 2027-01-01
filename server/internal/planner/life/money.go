package life

import (
	"cmp"
	"maps"
	"math"
	"regexp"
	"slices"
	"strings"
)

// Kinds are the kinds of account; savings and invest begin set aside: nobody buys bread with them.
var Kinds = []string{"cash", "card", "savings", "invest"}

// BeginsAside reports whether a new account of kind is set aside.
func BeginsAside(kind string) bool { return kind == "savings" || kind == "invest" }

// The kinds of a move and of a line of an account's history.
const (
	Check     = "check"
	Income    = "income"
	Transfer  = "transfer"
	Spending  = "expense"
	Opening   = "opening"
	Unwritten = "unwritten" // what a check found missing, or too much; also the category it is counted in
)

// Currencies are the ones a planner knows: web/src/lib/life/domain/currencies.ts and platform/rates, whose rates they have.
var Currencies = []string{"USD", "EUR", "GBP", "AED", "AMD", "ARS", "AUD", "AZN", "BAM", "BRL", "BYN", "CAD", "CHF", "CLP",
	"COP", "CZK", "DKK", "GEL", "HUF", "ILS", "INR", "ISK", "JPY", "KGS", "KRW", "KZT", "MDL", "MXN", "NOK", "NZD", "PEN",
	"PLN", "RON", "RSD", "RUB", "SEK", "SGD", "TRY", "UAH", "UZS", "ZAR"}

// whole are the currencies nobody has coins of.
var whole = []string{"CLP", "ISK", "JPY", "KRW"}

// InCoins is a converted sum as it is paid: cents, or whole yen.
func InCoins(amount float64, currency string) float64 {
	if slices.Contains(whole, currency) {
		return round(amount)
	}
	return Cents(amount)
}

// Cents is amount without floating-point dust.
func Cents(amount float64) float64 { return round(amount*100)/100 + 0 }

// IsCurrency reports whether the planner knows a currency.
func IsCurrency(id string) bool { return slices.Contains(Currencies, id) }

var pair = regexp.MustCompile(`^[A-Z]{3}/[A-Z]{3}$`)

// Rates is everything a sum can be converted by: the person's own rates first, then the day's.
type Rates struct {
	// Own is "USD/MDL" → how many lei a dollar is.
	Own map[string]float64
	// Market is how much of each currency one unit of a base buys; nil = not known.
	Market map[string]float64
}

// Of is how much of to one unit of from is; ok is false when nobody knows, which is never 1.
func (r Rates) Of(from, to string) (rate float64, ok bool) {
	if from == to {
		return 1, true
	}
	if v := r.Own[from+"/"+to]; v > 0 {
		return v, true
	}
	if v := r.Own[to+"/"+from]; v > 0 {
		return 1 / v, true
	}
	if one, other := r.Market[from], r.Market[to]; one > 0 && other > 0 {
		return other / one, true
	}
	return 0, false
}

// Account is a place where money is.
type Account struct {
	Key, Name, Kind, Currency string
	Aside                     bool
	Closed                    string // the day it was closed, "" = it is open
}

// Open reports whether money can still come to it and go from it. A closed one is gone from that day on; the months before
// keep it.
func (a Account) Open() bool { return a.Closed == "" }

// Spend is an expense: Amount in the main currency by the rate of when it was written; Own in the currency of Account,
// when it says which.
type Spend struct {
	Key, Date, Category, Name string
	At                        float64
	Amount                    float64
	Account                   string // "" = none
	Own                       float64
}

// Move is a check, income or a transfer.
type Move struct {
	Key, Date, Kind string
	At              float64
	Account, To     string  // a transfer leaves Account for To
	Sum             float64 // what a check found, what came in, what a transfer took out
	In              float64 // what a transfer put in, in the other currency
	Rate            float64 // of a check, 0 = not known then
	Name            string
}

// Budget is a category with its limit for a month, 0 = none.
type Budget struct {
	Key, Name string
	Max       float64
	// Since is the limits with the months they began in, "2027-01" → 300 (domain/limits.ts).
	Since map[string]float64
	// Gone: it was removed. It is not offered any more; what was spent on it keeps its name.
	Gone bool
}

// In is the limit it had in a month; current is the month it is now. Before the first limit that is known the oldest counts.
func (b Budget) In(month, current string) float64 {
	if month >= current || len(b.Since) == 0 {
		return b.Max
	}
	months := slices.Sorted(maps.Keys(b.Since))
	from := months[0]
	for _, m := range months {
		if m <= month {
			from = m
		}
	}
	return b.Since[from]
}

// MonthBudget is the key of the one amount for the whole month, which lives beside the categories.
const MonthBudget = "month"

// Money is the Money page.
type Money struct {
	Main     string // the currency amounts are written in
	Accounts []Account
	Spends   []Spend
	Moves    []Move
	Budgets  []Budget // the categories, without MonthBudget and without those that are gone
	Gone     []Budget // the removed ones
	Month    Budget   // the amount for the whole month
	Rates    Rates
}

// categories are those of a new planner (domain/blank.ts DEFAULT_BUDGETS); a record of one goes over it.
var categories = []Budget{{Key: "home", Name: "Home"}, {Key: "food", Name: "Food"}, {Key: "fun", Name: "Fun"},
	{Key: "travel", Name: "Getting around"}, {Key: "style", Name: "Style"}, {Key: "care", Name: "Care"}}

// categoryLooks are their picture and colour, for the first record of one.
var categoryLooks = map[string][2]string{"home": {"🏠", "#d99a1f"}, "food": {"🍜", "#e2603f"}, "fun": {"🎟️", "#7a5cc7"},
	"travel": {"🚋", "#2c93b8"}, "style": {"🛍️", "#d2487b"}, "care": {"🌿", "#2b9482"}, MonthBudget: {"🌷", "#5f9c86"}}

// ReadMoney reads it; market are the day's rates, nil when they are not known.
func ReadMoney(r *Records, market map[string]float64) Money {
	m := Money{Main: MainCurrency(r), Rates: Rates{Own: map[string]float64{}, Market: market}}
	own := r.Get(Doc, "rates")
	for name := range own {
		if v := own.Number(name, 0); v > 0 && pair.MatchString(name) && name[:3] != name[4:] && IsCurrency(name[:3]) && IsCurrency(name[4:]) {
			m.Rates.Own[name] = v
		}
	}
	for _, i := range r.List(Accounts) {
		if a, ok := readAccount(i); ok {
			m.Accounts = append(m.Accounts, a)
		}
	}
	for _, i := range r.List(Spends) {
		if s, ok := readSpend(i); ok {
			m.Spends = append(m.Spends, s)
		}
	}
	for _, i := range r.List(Moves) {
		if v, ok := readMove(i); ok {
			m.Moves = append(m.Moves, v)
		}
	}
	place := map[string]float64{} // one of ours without a record stands where a new planner has it
	for n, c := range categories {
		if place[c.Key] = float64(n + 1); r.Get(Budgets, c.Key) == nil {
			m.Budgets = append(m.Budgets, c)
		}
	}
	for _, i := range r.List(Budgets) {
		b := readBudget(i)
		switch {
		case i.Key == MonthBudget:
			m.Month = b
		case b.Gone:
			m.Gone = append(m.Gone, b)
		default:
			place[i.Key] = i.Order()
			m.Budgets = append(m.Budgets, b)
		}
	}
	slices.SortStableFunc(m.Budgets, func(a, b Budget) int {
		return cmp.Or(cmp.Compare(place[a.Key], place[b.Key]), strings.Compare(a.Key, b.Key))
	})
	return m
}

// PlaceCategory puts a category right before another, or right after it. Of ours without a record, those whose place would change
// get one, as on the page.
func PlaceCategory(r *Records, key, target string, after bool) {
	keys := []string{}
	for _, b := range ReadMoney(r, nil).Budgets {
		switch {
		case b.Key == key:
		case b.Key != target:
			keys = append(keys, b.Key)
		case after:
			keys = append(keys, target, key)
		default:
			keys = append(keys, key, target)
		}
	}
	for _, k := range keys {
		if r.Get(Budgets, k) == nil { // Arrange reads the place a record has: said for those that have none
			r.Put(Budgets, k, budgetRecord(r, k))
		}
	}
	r.Arrange(Budgets, keys)
}

// DressCategory gives a category another picture or colour; "" keeps the one it has.
func DressCategory(r *Records, key, picture, colour string) {
	o := budgetRecord(r, key)
	if picture != "" {
		o.Set("icon", picture)
	}
	if colour != "" {
		o.Set("c", colour)
	}
	r.Put(Budgets, key, o)
}

// SetOwnRate keeps the person's own rate, 1 one = rate other, once for both directions; 0 takes it away
// (domain/rates.ts withOwnRate).
func SetOwnRate(r *Records, one, other string, rate float64) {
	o := Object{}
	maps.Copy(o, r.Get(Doc, "rates"))
	delete(o, one+"/"+other)
	delete(o, other+"/"+one)
	if rate > 0 {
		o.Set(one+"/"+other, rate)
	}
	if len(o) > 0 {
		r.Put(Doc, "rates", o)
	} else {
		r.Remove(Doc, "rates")
	}
}

func readBudget(i Item) Budget {
	b := Budget{Key: i.Key, Name: i.Data.Text("name", ""), Max: math.Max(0, i.Data.Number("max", 0)), Gone: i.Data.Flag("gone"), Since: map[string]float64{}}
	since := ParseObject(string(i.Data["since"]))
	for month := range since {
		if v := since.Number(month, -1); v >= 0 && IsDay(month+"-01") {
			b.Since[month] = v
		}
	}
	return b
}

// Open are the accounts that are not closed.
func (m Money) Open() []Account {
	return slices.DeleteFunc(slices.Clone(m.Accounts), func(a Account) bool { return !a.Open() })
}

// MainCurrency is the currency a person's amounts are written in.
func MainCurrency(r *Records) string {
	return r.Get(Doc, "settings").oneOf("currency", "USD", Currencies...)
}

func readAccount(i Item) (Account, bool) {
	// In a wrong currency every sum of it would be wrong.
	currency := i.Data.oneOf("currency", "", Currencies...)
	return Account{Key: i.Key, Name: i.Data.Text("name", ""), Kind: i.Data.oneOf("kind", "card", Kinds...), Currency: currency,
		Aside: i.Data.Flag("aside"), Closed: i.Data.Day("closed")}, currency != ""
}

func readSpend(i Item) (Spend, bool) {
	o := i.Data
	s := Spend{Key: i.Key, Date: o.Day("date"), Category: o.Text("cat", "fun"), Name: o.Text("name", ""), At: o.Number("at", 0), Amount: o.Number("amt", 0)}
	account, _ := o.value("account").(string)
	if own := o.Number("own", math.NaN()); account != "" && !math.IsNaN(own) {
		s.Account, s.Own = account, own
	}
	return s, s.Date != ""
}

// readMove refuses a sum that is no number: a wrong balance would look like a right one.
func readMove(i Item) (Move, bool) {
	o := i.Data
	m := Move{Key: i.Key, Date: o.Day("date"), At: o.Number("at", 0), Kind: o.oneOf("kind", "", Check, Income, Transfer)}
	named := func(field string) string { s, _ := o.value(field).(string); return s }
	sum := func(field string) float64 { return o.Number(field, math.NaN()) }
	switch m.Kind {
	case Check:
		m.Account, m.Sum, m.Rate = named("account"), sum("sum"), math.Max(0, o.Number("rate", 0))
	case Income:
		m.Account, m.Sum, m.Name = named("account"), sum("amt"), o.Text("name", "")
	case Transfer:
		m.Account, m.To, m.Sum, m.In = named("from"), named("to"), sum("out"), sum("in")
	}
	ok := m.Date != "" && m.Kind != "" && m.Account != "" && !math.IsNaN(m.Sum) && (m.Kind != Transfer || (m.To != "" && !math.IsNaN(m.In)))
	return m, ok
}

// Line is one line of an account's history.
type Line struct {
	// Key is the record it is made of; of several checks that count as one the last.
	Key, Kind, Date string
	At              float64
	// Amount is in the account's currency; minus = it left.
	Amount         float64
	Name, Category string
	Other          string   // the account at the other end of a transfer
	Checks         []string // behind Opening and Unwritten
	Rate           float64  // at the check, 0 = not known then
}

// AccountNow is an account on a day.
type AccountNow struct {
	Account
	// Balance is set when Checked is: without a check nobody knows what is there.
	Balance float64
	Checked string // the day of the last check, "" = none
	// Lines are its history, newest first.
	Lines []Line
}

func inOrder(aDate, bDate string, aAt, bAt float64, aKey, bKey string) int {
	return cmp.Or(strings.Compare(aDate, bDate), cmp.Compare(aAt, bAt), strings.Compare(aKey, bKey))
}

// after: the person counted the money, so what is dated before, or was written earlier that day, is in the sum already.
func (l Line) after(c Move) bool { return l.Date > c.Date || (l.Date == c.Date && l.At > c.At) }

// Now is every account on today, closed ones too: what their checks found missing was spent (domain/accounts.ts
// accountsNow). No balance is ever stored.
func (m Money) Now(today string) []AccountNow {
	checks, written := map[string][]Move{}, map[string][]Line{}
	for _, s := range m.Spends {
		if s.Account != "" {
			written[s.Account] = append(written[s.Account], Line{Key: s.Key, Kind: Spending, Date: s.Date, At: s.At, Amount: Cents(-s.Own), Name: s.Name, Category: s.Category})
		}
	}
	for _, v := range m.Moves {
		line := Line{Key: v.Key, Kind: v.Kind, Date: v.Date, At: v.At}
		switch v.Kind {
		case Check:
			checks[v.Account] = append(checks[v.Account], v)
		case Income:
			line.Amount, line.Name = v.Sum, v.Name
			written[v.Account] = append(written[v.Account], line)
		case Transfer:
			line.Amount, line.Other = Cents(-v.Sum), v.To
			written[v.Account] = append(written[v.Account], line)
			line.Amount, line.Other = v.In, v.Account
			written[v.To] = append(written[v.To], line)
		}
	}
	out := make([]AccountNow, len(m.Accounts))
	for n, a := range m.Accounts {
		slices.SortFunc(checks[a.Key], func(x, y Move) int { return inOrder(x.Date, y.Date, x.At, y.At, x.Key, y.Key) })
		slices.SortFunc(written[a.Key], orderLines)
		out[n] = oneNow(a, checks[a.Key], written[a.Key], today)
	}
	return out
}

func orderLines(x, y Line) int { return inOrder(x.Date, y.Date, x.At, y.At, x.Key, y.Key) }

func oneNow(a Account, checks []Move, written []Line, today string) AccountNow {
	now := AccountNow{Account: a}
	var found []Line
	counted, sum := 0, 0.0 // the written lines up to a check, and their sum
	var before *Move
	var sumBefore float64
	var keys []string
	for i, c := range checks {
		for counted < len(written) && !written[counted].after(c) {
			sum = Cents(sum + written[counted].Amount)
			counted++
		}
		keys = append(keys, c.Key)
		// Two checks of one day with nothing between them are one, the last: a sum mistyped and mended is no spending.
		if i+1 < len(checks) && checks[i+1].Date == c.Date && (counted == len(written) || written[counted].after(checks[i+1])) {
			continue
		}
		line := Line{Key: c.Key, Date: c.Date, At: c.At, Checks: keys}
		keys = nil
		if before == nil {
			line.Kind, line.Amount = Opening, c.Sum
			found = append(found, line)
		} else if amount := Cents(c.Sum - before.Sum - (sum - sumBefore)); amount != 0 {
			line.Kind, line.Amount, line.Rate = Unwritten, amount, c.Rate
			found = append(found, line)
		}
		before, sumBefore = &checks[i], sum
	}
	if len(checks) > 0 {
		last := checks[len(checks)-1]
		now.Checked, now.Balance = last.Date, last.Sum
		for _, l := range written[counted:] {
			if l.Date <= today { // what is dated ahead moves it on its day, not before
				now.Balance = Cents(now.Balance + l.Amount)
			}
		}
	}
	now.Lines = append(slices.Clone(written), found...)
	slices.SortFunc(now.Lines, func(x, y Line) int { return orderLines(y, x) })
	return now
}

// Mistake reports whether it has nothing but the day it was opened: removed, it is erased and not closed (isMistake).
func (a AccountNow) Mistake() bool {
	for _, l := range a.Lines {
		if l.Kind != Opening {
			return false
		}
	}
	return len(a.Lines) == 0 || a.Lines[0].Date == a.Checked
}

// Worth is an account's balance in the main currency; ok is false without a check or a rate.
func (m Money) Worth(a AccountNow) (float64, bool) {
	rate, ok := m.Rates.Of(a.Currency, m.Main)
	return a.Balance * rate, ok && a.Checked != ""
}

// Pile adds accounts up in the main currency: converted first, rounded last. uncounted are those without a check or a
// rate; ok is false when none could be counted.
func (m Money) Pile(accounts []AccountNow) (sum float64, uncounted []AccountNow, ok bool) {
	for _, a := range accounts {
		worth, known := m.Worth(a)
		if !known {
			uncounted = append(uncounted, a)
			continue
		}
		sum += worth
	}
	return InCoins(sum, m.Main), uncounted, len(accounts) == 0 || len(uncounted) < len(accounts)
}

// NotWritten is what checks found missing on the accounts at hand, as spending of the day of the check (domain/accounts.ts
// unwrittenSpending). Shares that fell are no spending, and money that turned up is none.
func (m Money) NotWritten(accounts []AccountNow) []Spend {
	var out []Spend
	for _, a := range accounts {
		if a.Aside {
			continue
		}
		for _, l := range a.Lines {
			if l.Kind != Unwritten || l.Amount >= 0 {
				continue
			}
			rate, ok := l.Rate, l.Rate > 0
			if !ok {
				rate, ok = m.Rates.Of(a.Currency, m.Main)
			}
			if ok {
				out = append(out, Spend{Key: l.Key, Date: l.Date, At: l.At, Category: Unwritten, Name: NotWrittenName, Account: a.Key,
					Own: -l.Amount, Amount: InCoins(-l.Amount*rate, m.Main)})
			}
		}
	}
	return out
}

// Names we give, not the person: stored in English in every language (domain/originals.ts).
const (
	NotWrittenName = "Not written down"
	NoName         = "Expense"
)

// Total adds amounts of the main currency.
func Total(spends []Spend) float64 {
	sum := 0.0
	for _, s := range spends {
		sum += s.Amount
	}
	return Cents(sum)
}

// ByCategory is what each category cost, rounded after every step as the page does.
func ByCategory(spends []Spend) map[string]float64 {
	out := map[string]float64{}
	for _, s := range spends {
		out[s.Category] = Cents(out[s.Category] + s.Amount)
	}
	return out
}

// Limit is what a month is measured against: its one amount, or without it the categories together, those removed since
// among them; 0 = nothing set. current is the month it is now.
func (m Money) Limit(month, current string) float64 {
	if one := m.Month.In(month, current); one > 0 {
		return one
	}
	sum := 0.0
	for _, b := range m.Budgets {
		sum += b.In(month, current)
	}
	if month < current {
		for _, b := range m.Gone {
			sum += b.In(month, current)
		}
	}
	return Cents(sum)
}

// PerDay is what can be spent on each day left of a month, today among them; 0 for another month or when nothing is left.
func PerDay(left float64, month, today string) float64 {
	if month != today[:7] || left <= 0 {
		return 0
	}
	return Cents(left / float64(MonthDays(month)-DaysBetween(month+"-01", today)))
}

// PutLimit writes a category's limit, or the month's (MonthBudget), from a month on (domain/limits.ts withLimit).
func PutLimit(r *Records, key string, limit float64, month string) {
	o := budgetRecord(r, key)
	setLimit(o, key, Cents(limit), month)
	r.Put(Budgets, key, o)
}

// RenameCategory gives a category another name.
func RenameCategory(r *Records, key, name string) {
	o := budgetRecord(r, key)
	o.Set("name", name)
	r.Put(Budgets, key, o)
}

// RemoveCategory marks a category as gone: one of ours would come back with its record, and what was spent on it keeps its
// name. Its limit ends with it.
func RemoveCategory(r *Records, key, month string) {
	o := budgetRecord(r, key)
	setLimit(o, key, 0, month)
	o.Set("gone", true)
	r.Put(Budgets, key, o)
}

// AddCategory writes a category of the person's own.
func AddCategory(r *Records, key, name, picture string, limit float64, month string) {
	o := Object{}
	o.Set("name", name)
	o.Set("icon", picture)
	o.Set("c", palette[len(r.List(Budgets))%len(palette)])
	o.Set("max", 0)
	o.Set("_o", max(r.Append(Budgets), float64(len(categories)+2)))
	setLimit(o, key, Cents(limit), month)
	r.Put(Budgets, key, o)
}

func setLimit(o Object, key string, limit float64, month string) {
	b := readBudget(Item{Key: key, Data: o})
	if limit == b.Max {
		return
	}
	before := AddDays(month+"-01", -1)[:7]
	last, known := "", 0.0
	for _, m := range slices.Sorted(maps.Keys(b.Since)) {
		last, known = m, b.Since[m]
	}
	if b.Max != known && last < before { // set before months were kept
		b.Since[before] = b.Max
	}
	b.Since[month] = limit
	for _, m := range slices.Sorted(maps.Keys(b.Since)) { // no limit is none to remember, unless there was one before
		if b.Since[m] != 0 {
			break
		}
		delete(b.Since, m)
	}
	o.Set("max", limit)
	o.Set("since", b.Since)
}

// budgetRecord is a budget's record to change.
func budgetRecord(r *Records, key string) Object {
	if o := r.Get(Budgets, key); o != nil {
		return o.Clone()
	}
	// The first record of one of ours: whole, in the place it has on the page.
	place, name := float64(len(categories)+1), "This month"
	for n, c := range categories {
		if c.Key == key {
			place, name = float64(n+1), c.Name
		}
	}
	o := Object{}
	o.Set("name", name)
	o.Set("icon", categoryLooks[key][0])
	o.Set("c", categoryLooks[key][1])
	o.Set("max", 0)
	o.Set("_o", place)
	return o
}
