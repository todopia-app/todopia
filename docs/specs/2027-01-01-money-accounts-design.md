# Money: accounts in several currencies

- **Status:** built; approved by the owner 2027-01-01 on a stand, with changes to the first mockup: this text says what is there. The rules
  marked *(call)* are the agent's and his to change.
- **Extends:** [life pages](2026-12-31-life-design.md), [ADR 0096](../adr/0096-life-records.md).

## 1. Why

The Money page knows what was spent and what the month's budget is, and nothing of the money itself: cash in two currencies,
several cards, savings, shares. Its big number ("$1,760 left") reads as money one has; the owner took it for that himself.

**Success:** a person with accounts sees at once how much they have and how much they may still spend, and cannot mix the two
up. A person without accounts sees the page of today plus one quiet line.

**Anti-goals:** bookkeeping; a page that asks for every purchase; a number that is wrong without saying so; a bank's password.

**Not now:** share prices, debts and loans, charts of wealth, shared accounts, reading statements by an AI assistant (it will
write into these same accounts later), business and personal parts, a goal tied to an account, Android and iOS.

## 2. Approaches

1. **A card on the page** (picked): nothing to learn, grows with what a person adds. A long list has to fold.
2. A second tab "Accounts": most room, but the main answer is a click away.
3. The total first, the month below: strongest for a person who tracks everything, in the way of one who only writes down
   spending.

## 3. The page

With at least one account **My money** lies across the page: the sum, the accounts, and at its end the strip, what came and went
this month (`January +$480 −$760`). Under it three columns: **You can still spend in January** with the categories, **Spending**,
and **Spending by day** above **Last 6 months**. Without accounts the page is the same but for that card, with one line above:
"+ Add an account" and a few quiet words. A narrower page stacks the cards, a phone one under the other.

- **My money is one sum**, what is set aside included: it is the person's own. Up to five accounts, then "3 more"; what is set
  aside is one line that unfolds, or a row like the others when it is a single account. A row: icon of the kind, name, the amount
  in the account's own currency, and small the same in the main one. Only when nothing was written down or counted for more than a
  day the sum says "checked 27 December": money goes every day.
- **You can still spend in January** replaces "left until the end of the month". Categories are the person's own: added, renamed,
  drawn, limited, removed. A removed one is marked and keeps its name for what was spent on it.
- **Spending** stands by days, a day of several lines with its sum; what fits the card, then "Show all". A day picked in the
  calendar begins the list, a search looks through every month. A line opens its expense, income or transfer with Save and Delete.
- **Every month whole.** The arrows and the bars of the six months turn the page: accounts as they stood on its last day, what came
  and went, spending by day, in the exchange rates of that day and under the limits of then. An account nobody had counted says
  "Fill in"; filled in, what is missing until the next check is spending of the month after. Limits of the past are only read.
- Every state is calm: a negative balance is a fact, not an alarm.

**An account's window:** name, balance, the same in the main currency, "checked …", two buttons, *Correct the balance* and
*Transfer*, then its history (newest first, 20, then "show all"), each entry removable with Undo. A quiet menu changes name,
kind, currency (only while it has no entries but its first check) and whether it is set aside, and removes the account. In a
month of the past it has the balance of then, *Correct the balance*, and for an account closed since *Open again*.

**A new account:** name, kind, currency, how much is there now. The kind offers a name ("Cash", "Card") so that the name may
stay untouched. Currency begins with the main one.

**One line for an expense.** `fish 100 cash usd`, in the card of Spending or in the form: what, how much, who paid, and where it is
filed. The account is found by its name, whole or begun, with the endings and little words of the language around it (`с карты`,
`kártyával`, `カードで`); of several with one name the currency decides, then the one used last. The category is what was chosen for
the same thing before, else the person's own one the line names, else the words of the language, where the longest one found
decides (`dog food` is no food). The line says what it understood before Enter; the form fills itself in, and never what was
picked by hand. `iphone 15 1200` cost 1,200, `карта памяти 300` is a thing.

**The expense form** becomes *Expense | Income*. "From" (for income "To") shows only when there are two accounts or more; with
one, it is that one. It begins with the account used last on this device. The amount is in the account's currency, and its sign
stands beside the field. Income has no category. Without any account there is no switch and the form is today's.

**Transfer:** from, to, amount; with two currencies a second amount, filled in by the rate and free to change. It is neither
spending nor income. Opened from its line it can be changed, with its day; another amount then follows the transfer's own rate.

**Quick add** ("coffee 40"): with accounts, the expense goes to the account used last that is not set aside; an amount without
a currency is in that account's; a price in another currency is paid by an account that has it, else converted. Without a sign a
number is a price only behind something one pays for (`coffee 40`, not `chapter 12`). The preview names the account. *(call)*

## 4. What is kept

Two new collections of `life_record`, `accounts` and `moves`, and optional fields on a spend. The server's list of collections
grows by the two; nothing else changes on the wire. **The server must be deployed before the web app**, as for the life pages.

```ts
interface Account { id; name: string; kind: 'cash' | 'card' | 'savings' | 'invest'; currency: CurrencyId; aside: boolean; closed?: Day }
type Move = { id; date: Day; at: number /* ms, when written */ } & (
  | { kind: 'check'; account: string; sum: number; rate?: number }  // "there is this much now"; what its currency was worth then
  | { kind: 'income'; account: string; amt: number; name: string }
  | { kind: 'transfer'; from: string; to: string; out: number; in: number });
interface Budget { …today's; since?: Record<Month, number> /* limits by the month they began in */; gone?: boolean }
interface Spend { …today's; at?: number; account?: string; own?: number /* in the account's currency */ }
```

- `savings` and `invest` begin set aside, `cash` and `card` on hand; the person may change it.
- A spend's `amt` stays in the main currency, so that budgets, months and keepsakes work as they are. It is converted once, by
  the rate of the moment it is written; `own` is what left the account.
- Everything is read defensively in `domain/repair.ts`: an unknown currency, a move of an account that is gone, a sum that is
  no number never break the page.
- Opening an account writes the account and its first check as one change, one undo step. So does every form here.
- **Removing an account closes it** (`closed`, the day): gone from then on, in the sums, the pickers, the line and the assistants'
  tools; there in the months before, whole. Its spending, income and checks stay. It can be opened again from a past month. Only one
  with nothing but its first check, a mistake, is erased.
- **A limit begins with its month:** `max` is the one in force, `since` keeps the earlier ones, so a month of the past shows what was
  in force then, and one before the first known limit the oldest. An older client keeps the field and changes `max` alone; the next
  change fills in what it left. Two devices: the record is the unit, as for every budget. Every limit is written by `withLimit`.


## 5. How the numbers are made

Pure functions in `domain/accounts.ts`; no balance is ever stored.

- **The balance outranks the entries.** An account's balance is its latest check plus what was written down after it: entries of
  a later day, and entries of the check's own day whose `at` is later. An entry dated before the check does not move the
  balance: the person counted the money when it was already gone. An entry dated ahead leaves the balance on its day, not before:
  "how much is there now" would be wrong until then.
- **Not written down:** between two checks, the second sum minus the first minus the entries between them. It is derived, never
  stored, so writing a forgotten purchase down later makes it smaller by itself. The history shows it as an entry of the day of
  the second check; zero is not shown. Two checks of one day with nothing written between them are one, the last: a sum
  mistyped and mended is no spending.
- On accounts that are not set aside only, a *negative* "not written down" counts into the month's spending on the day of the check, as a line of
  its own among the categories and in Spending, without a category. Otherwise a person who only corrects balances would read "spent $0".
  A positive one is shown in the history and counts nowhere. Accounts set aside (shares) change their worth, and that is not
  spending. It is worth what it was at the check (`rate`), so that a past month stands still. It does not touch quiet days, the keepsakes or the count of expenses. *(call)*
- Money is rounded to cents after every step; sums of several currencies are converted first and rounded last.
- **The same day on two devices:** two checks of one account order by `date`, `at`, then id, so every device shows one balance.
- **The end of a past day** (`accountsAt`): the same rules over what is dated up to it, as if the rest had not happened yet.
- Changing the main currency converts the sums of My money at once. What was spent keeps its numbers, as today.

## 6. Exchange rates

- **Source:** [Frankfurter](https://frankfurter.dev) v2 (MIT, no key, no quota): blended daily rates of central banks. Checked
  2027-01-01: all 41 currencies of `domain/currencies.ts` are there, the Moldovan leu among them.
- **The server asks, never the browser:** `GET /api/life/rates` (signed in, rate limited) answers
  `{"base":"USD","date":"2027-01-01","rates":{"EUR":0.94,…}}` with our currencies only. One copy in memory for everybody,
  refreshed in the background after 12 hours, single flight, with the source's `ETag`; a failed refresh keeps the old copy
  and is logged. Nothing about a person leaves the server. `TP_RATES_URL` points a self-host elsewhere; `off` switches it off
  (empty is the default, as for every variable). `date` is that of the oldest rate in the answer, and a rate more than ten days
  behind the newest is left out.
- **A month that is over** is counted in the rates of its last day, its income too: `?date=2026-11-30`, at most ten years back. A day's
  table is asked for once and kept, by the server in memory and on the device; within three days of it again, since some banks are
  late. Until it is here the page shows today's conversion. One's own rate goes first there as well.
- **The client** keeps the last answer on the device and never waits for it: the page draws from the copy, asks in the
  background only when there are accounts in two currencies, and at most twice a day.
- **Without a rate** an account is shown in its own currency, stays out of the large sum, and the card says so in one line. An
  expense from it asks for the sum in the main currency too, a transfer for both; quick add keeps it as a note.
  A rate that is older than a week is shown with its date. A wrong number that looks right is the worst outcome here.
- **One's own rate** (Argentina, a street exchange): in the account's window the line in the main currency opens a field,
  "1 USD = … MDL". It is kept in `doc/rates` for the pair, used everywhere, and removed by emptying it.

## 7. Quality

- All strings in the 29 languages of `life/words`, money through `f.money`, plurals through `f.count`.
- All 16 themes dress the new card, rows and window; 390 px, 768 px and 1440 px; long names, 10-digit sums, 12 accounts.
- Commands: "Add an account" and "Transfer money" in `⌘K`, as the other actions of the pages.
- Keyboard and screen reader: rows are buttons with full names, forms say their errors, focus returns.
- A calendar-only person loads nothing more; the size budgets hold.
- Tests: the rules of §5 as unit tests (the order of checks and entries, backdated entries, two devices, currencies, rounding),
  repair of broken records, records round trip and one undo step for each form, the page and forms in the browser, one e2e flow
  (add two accounts in two currencies, spend, transfer, correct, undo, reload), the endpoint and the source's failures in Go.
- The filled example gets the four accounts of the mockup and two set aside.
