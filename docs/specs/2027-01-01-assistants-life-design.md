# AI assistants on the life pages

- **Status:** the scope approved by the owner 2027-01-01 ("all pages"); the rules below are the agent's calls and his to change.
- **Extends:** [AI assistants](2026-12-13-ai-assistants-design.md), [ADR 0072](../adr/0072-assistant-writes-and-undo.md),
  [life pages](2026-12-31-life-design.md), [money accounts](2027-01-01-money-accounts-design.md). Decisions: [ADR 0101](../adr/0101-assistants-life.md).

## 1. Why

An assistant reads and changes tasks, lists, tags and goals, and sees nothing of the pages beside the calendar. People should be
able to say "write down coffee, 40 lei, from the card", "tick today's workout", "add these five books with covers", "how much did
I spend on food in December?". Money matters most: once a week a person hands over bank statements, the assistant files the
spending and checks the balances.

**Success:** each of these takes one or two calls and the pages show it at once; a statement filed twice changes nothing the
second time; whatever an assistant did is undone with one click for 30 days.

**Anti-goals:** a tool per collection; an assistant that adds up hundreds of lines; money or a journal read by an assistant
because nobody noticed a setting; advice on where to invest.

## 2. The switches

The person decides whether assistants see Money and Journal: `user_settings.assistants_money` and `assistants_journal`, both false in
the database, one answer for all the account's assistants.

- **When connecting** (ADR 0103): two checkboxes on the consent page. For a first assistant both are ticked; with one connected already
  they show what holds now, and a line says they are the same for every assistant. Allow sets exactly what is ticked, in one transaction
  with the connection. Cancel, closing the page, a renewed token and connections made before change nothing.
- **At any time** in Settings → AI assistants ("What assistants may see"), the command `settings.assistantsSee {page, on}`.
- No tool can write the two, nor can an undo.

- **Money** is accounts, moves, expenses, limits and rates. **Journal** is the whole page of a day: its words and its mood, which
  are one record.
- While one is closed, its tools answer one sentence: what is closed and where the person opens it. The check comes before
  anything about the call is looked at, and for a write again inside the transaction.
- Nothing else tells of it either: `undo_change` of an action that touched a closed page is refused the same way (the person
  undoes it in Settings), and keepsakes won by money or the journal are left out of `get_life_pages`.

## 3. The tools

Twelve, by what a person wants. All take `zone`, writes take `summary`, as the existing ones.

| Tool | For | Input |
| --- | --- | --- |
| `get_habits` | today's habits, water, the last seven nights | – |
| `update_habits` | tick or count, for today or the six days before; a night; a new habit; a change of one | `log [{habit, done / amount / add, day}]`, `sleep [{day, bed, wake}]`, `create`, `update` |
| `get_money` | accounts with their balances; a period's totals, by category and by month; its entries, a page of them | `month` or `from` / `to`, `text`, `category`, `account`, `kind`, `page`, `limit` |
| `record_money` | expenses, income, transfers, balance checks, up to 100 in a call | `entries [{kind, date, amount, currency, account, to_account, received, category, name, main_amount}]`, `account`, `allow_duplicates` |
| `manage_money` | accounts, categories, limits, a mended entry | `create_accounts`, `update_accounts`, `categories`, `limits`, `month_limit`, `update_entries` |
| `get_journal` | one day whole, or a range of days | `day` or `from` / `to`, `text`, `page` |
| `write_journal` | a day's words and mood | `day`, `text`, `win`, `thanks`, `let_go`, `mood`, `replace` |
| `get_books` | the shelves | `shelf`, `text`, `page` |
| `manage_books` | new books, progress, covers | `create`, `update` with `cover_url` |
| `get_life_pages` | pinboard, countdown, this week's check-in, keepsakes | – |
| `manage_life_pages` | pins, the countdown, the check-in's words | `create_pins`, `update_pins`, `countdown`, `check_in` |
| `remove_life_items` | everything that is taken away; the only destructive one | `habits`, `books`, `pins`, `money_entries`, `accounts`, `categories`, `countdown` |

Goals have their own tools already; notes become ordinary todopia notes. Both collections are left alone.

## 4. Rules

- **One call, one transaction, one action.** The engine gets `ApplyFn`: the workspace is locked, the records are read, the
  mutations are built from them and applied as the person. A record is one JSON document, so a change built from an older copy
  would undo what a phone wrote a second ago.
- **A record keeps every field it has.** A tool changes named fields of the stored object. Of two rows with one key the later
  counts and is the one written; removing purges all of them. Over 128 KB is refused in words.
- **The same meaning as the web app.** `planner/life` reads the records as `web/src/lib/life/domain` does; both sides run the cases
  of `proto/testdata/life/`. Today is the person's day in their zone; a device further east that is in tomorrow already takes
  everybody there, as on the web.
- **What the app counts for itself stays the app's:** keepsakes and their counters, finished tasks.
- **Habits:** a tick of today follows the web's `withProgress`. A past day is done or not, since only that is kept; the habit's row
  of days is counted again. Adding or removing a habit settles the day streak first, as the web does.
- **Books:** a cover is fetched by the same guarded client as in the app, before the transaction. A cover that cannot be had is
  reported, the book is added. A book that is on the shelf is not added twice.
- **Journal:** text is added under what is there. `replace` says otherwise, and only when the person asked.

### Money

- An amount is in the account's currency unless the call names another; `amt`, in the main one, is converted once, by the rate of the
  moment. Without a rate the call is refused and asks for `main_amount`. Nothing is guessed.
- With several accounts an entry names one. With one it is that one.
- **Duplicates:** an entry with the kind, account, day, sum and name of one that is there is skipped and reported. It counts:
  two coffees in a statement are two the first time and none the second. The same sum on the same day under another name is
  written and reported as a look-alike: it may be what the person wrote by hand.
- **Order:** entries are written in the order of the call, so a closing balance sent last checks what came before it. The answer
  says what each check found not written down, and every balance it touched.
- Totals are those of the page: transfers are neither spending nor income, what checks found missing counts as spending. Income is
  summed by currency.
- Removing an account does what the app does: one that was used is closed and keeps its past, one made by mistake is erased. A closed one is
  not offered any more and can be named only to read what was. A removed category is marked and keeps its name for what was spent on it.
- A limit holds from this month on; the months before answer with the one they had.

## 5. Undo

As for tasks (ADR 0072 §6), by groups of fields, each only while it still holds what the action wrote:

- A changed record gets its former fields back. Fields that mean something only together (a habit's progress, a sum and its
  account, a book's place) go together; a document such as the sleep of a week goes whole.
- A removed record is made again with its id, unless something stands under its key since.
- A created record is removed only while it is as it was written: there is no trash to find it in later. Otherwise it is kept and counted.
- Streaks and day shares written along the way go back silently and are never counted.

## 6. Limits

Existing ones: 120 calls and 30 writes a minute, without access nothing is written, a log line has no content. A page is at most
100 entries; texts in lists are cut and say so. Covers and pictures: 120 an hour, 5 MB each.

## 7. Left out

Reading pictures; file import; habit reminders; Android and iOS settings (they neither show nor write the two fields). Built since
([ADR 0103](../adr/0103-assistants-do-everything.md)): the main currency, own rates, order everywhere, a category's look, an account opened again, any line of
money mended, pins' places, the week put away and its focus, breathing.

## 8. Tests

The corpus on both sides; every rule of §4 and §5 in integration tests through MCP, above all a statement filed twice, each balance
rule, undo after a change by the person, and that a closed page shows in no answer, error or undo.
