# Two levels of access, two sites

Date: 2027-01-01. Decisions: [ADR 0110](../adr/0110-two-levels.md) (levels), [ADR 0111](../adr/0111-two-sites.md) (sites).
Amends the [billing spec](2026-12-04-billing-design.md) and [ADR 0064](../adr/0064-access-and-billing.md).

todopia stays one product: one code, one server, one database, one kind of account. Two things are added. Access has a
**level**: the full version, or **Chill**, the planner with everything but its connections, bought once. And the same
server answers as two **sites**, todopia.app and chillplanner.com, which differ only in how a person is met.

## 1. The levels

| | Chill, $9.99 once | Full: trial, year, Lifetime, self-host |
|---|---|---|
| Calendar, tasks, goals, notes, habits, money, journal, books, pinboard, themes, reminders, sync, phones | yes | yes |
| Calendars from other apps (Google, Outlook, iCloud, links) | no | yes |
| AI assistants, and Raycast, which signs in as one | no | yes |
| Imports (TickTick, Todoist, Microsoft To Do) | no | yes |
| Room for files | the default quota (1 GiB) | the paid quota (10 GiB; the trial has the default) |

**The row.** `Entitlement.full_until` (field 10) is the end of the full version on an account whose access goes on after
it; then `access_until` is unset. Level = Chill when `full_until` has passed, else full. So one row says "a year until
May, then Chill", and no job flips it. `access.Compute` stays pure: what gives the full version is computed as before, and
a paid Chill turns its end from `access_until` into `full_until`. `PLAN_CHILL` (7) is the plan of an account that paid for
Chill alone; under a year pass the plan stays `YEAR_PASS`.

**Old clients.** They read access from `access_until`: unset is "can edit", on Android, in an old web tab, and iOS has no
gate at all. An unknown plan decodes as unspecified on Android, which can edit too. An old client shows the connect
buttons and gets 402; nothing else changes for it.

**The gates (server).** `engine.HasFull` is the one definition.

| What | Where | Answer at the Chill level |
|---|---|---|
| Connect, replace, refresh a calendar | `calendarapi.full` | 402 `full_version` |
| The calendars' background sync | `ClaimCalendarJobs`, `NextCalendarJobWake` | jobs wait, due and unclaimed |
| A new assistant | `mcpapi.fullVersion`, at Allow | 402 `full_version` |
| A connected assistant, Raycast | `mcpapi.gateTools`, before every tool | the tool says so, nothing is read or changed |
| An import, a connection to Microsoft To Do | `importapi.full` | 402 `full_version` |
| Files | `entity.Quota` by the plan at the moment | the default quota; stored files stay |

Allowed on purpose: disconnecting, undoing an old import, an import's preview, hiding and colouring a connected
calendar's events (they stay as they were at the last sync). An account without any access keeps today's answers (402
`payment_required`; assistants may read).

**The client** shows the level where a person reaches for a feature: one line in the place of its buttons
(`widgets/FullVersion`), what it is, what the upgrade costs now, a link. What was connected reads "Paused". Settings →
Plan shows the level. Nothing else advertises it. The paywall, opened by the person, offers Chill where it is sold: one line
on todopia, the first choice on Chill Planner.

**Money.**

- Chill is a one-time catalog price of the site's till (§3.1): `TP_DODO_PRODUCT_CHILL` on Chill Planner,
  `TP_PADDLE_PRICE_CHILL` on todopia; empty = not sold there, and no screen names it.
- Money back, as the pages and the paywall say it: 7 days for Chill, 30 for the full version and the upgrade. It is not
  enforced; a refund made later is honoured the same.
- **The upgrade** is the Lifetime at the ladder's price of the moment less what was paid for Chill, worked out by the
  server twice: to show it (`GET /api/billing/upgrade`) and to charge it (the checkout). At most Chill's price is taken
  off (the tax may have come on top), exactly that when Chill was paid in another currency. The year costs the same with
  Chill as without; after it the account is at Chill again.
- A refund or chargeback of Chill ends it. Of an upgrade: the Lifetime ends, Chill stays. Chill refunded under a paid
  upgrade: the Lifetime stays, and the log asks a person to refund both or neither.
- **Paid twice** (two tabs, two devices): the second payment for Chill, or a Chill on an account with a Lifetime, is
  recorded and refunded by the server (§3).

## 2. The sites

`internal/platform/site` is the list: todopia, whose address is `TP_PUBLIC_ORIGIN`, and Chill Planner, only when
`TP_CHILL_ORIGIN` is set. The web build has the same list by host name (`web/src/lib/core/site.ts`).

| | todopia | Chill Planner |
|---|---|---|
| Opens on | the calendar | Today |
| Life pages for a new account | off | on |
| Start | the trial | pay first |
| Sign-in | password, Google, GitHub, LinkedIn | a code by mail |
| Mail from | `TP_MAIL_FROM` | `TP_CHILL_MAIL_FROM` |
| Sells through | Paddle | Dodo Payments |

**How a request finds its site, and why a foreign one cannot.** `cmd/server` builds one whole handler tree per site, each
closed over its own address from the configuration: every check of `Origin`, every cookie answer, OAuth callback, MCP
document and mail link of that tree has that one address. `site.Handler` picks the tree by the request's `Host`, compared
as a whole with the configured hosts. Consequences:

- No address is built from anything a client sent: `Host` only chooses between constants, `X-Forwarded-Host` and
  `Forwarded` are never read.
- A page of the other site is a foreign origin: `https://chillplanner.com` may not POST to todopia.app, nor open its
  WebSocket. The cookie is host-only, so a session of one site is not one on the other; the same person signs in on each.
- An unknown host gets `421` and no tree. Only `/healthz` answers on every host (the deploy asks it on the loopback).
- With one site there is nothing to choose: the tree answers every host, as it did. A self-host behind a proxy that
  rewrites `Host` keeps working.
- All sites have one scheme, checked at start, so one cookie rule holds.

**An account remembers its site** (`app_user.site`), for mail the server sends by itself and for defaults. Signing in
works on both. The lifecycle mail and the weekly report are written for todopia, so accounts of another site get
neither until it has its own.

**The life pages' switch** is `user_settings.life_pages`: on, off, or never chosen, which reads as what the site opens with:
off on todopia, on on Chill Planner. So at the release every account that exists is off on todopia without a write to its
row, and nobody's choice is overwritten, because there was none before. An account made on Chill Planner is created with
on, so it has them on todopia too. It takes the place of `nav_hidden`, which was never released.
The dev account is set to on at a dev server's start unless it was switched by hand.

**The landing** of each site is a file of the same build: `index.html`, and `chill/index.html`. Caddy chooses by host in
production, Vite in dev.

**A second host in `deploy/`** is off until `CHILL_HOST` is set.

**What names todopia there.** Nothing that a person meets on Chill Planner's host says or shows it, except where the law or
a policy names the service:

- The interface's words are renamed as they are read (`core/site.ts` `named`); so are the assistants' tools, their
  instructions, refusals and notes, on their way out (`assistants/tools/name.go`). What a person wrote is never renamed.
- The mascot and the icons that wear it are todopia's: the paywall, a goal's road, the consent page and the import show the
  site's mark (or a dot), the themes are discs in their own colours, and Settings and `⌘K` have neither the mascot nor the
  app icons.
- **The welcome tour** there shows what a buyer of Chill has, in four calm scenes: Today with its habits, a theme, the month's
  money, a day planned in the calendar. Nothing of the full version, whose owner finds calendars and imports in Settings.
  One button: Choose a theme.

## 3. Pay first

On a site that sells before there is an account (`PayFirst`, and its till sells Chill). Written for both tills; the words
below are Paddle's, what differs at Dodo is in §3.1. The secret that ties a
browser to its purchase is a random cookie, `tp_purchase`, of which the server stores the hash.

1. `POST /api/billing/buy` opens a Paddle transaction of the Chill price without an account (or the signed-in account's
   ordinary checkout). Paddle's form asks for the e-mail address.
2. Paddle's `transaction.completed` brings the purchase. The server asks Paddle for the customer's address. An account
   with that address gets Chill at once. Without one the purchase waits under the address, and one mail says where to sign
   in, so a closed tab loses nothing.
3. The person signs in with a code sent to an address. The account is made in the transaction that confirms the code, and
   takes what waits under that address.

| Case | What happens |
|---|---|
| The tab is closed after paying | The purchase waits; the mail and any later sign-in with that address find it |
| The webhook is late | The sign-in works, the account shows that Chill is on its way; the purchase joins it when it comes |
| The address has an account | Chill is added to it; the buyer is not signed in, they still need the code |
| Somebody types another person's address | That person gets Chill; the payer gets no access to anything |
| The address was mistyped | Signed in with the right one, in the same browser, the cookie brings the purchase over (`POST /api/billing/purchase/claim`), as long as nobody has taken it |
| Paid twice | The second is refunded by the server, with retries; refused before paying when signed in |
| Refunded or charged back before the sign-in | It stops waiting |
| The refund's event comes before the payment's | It is recorded refunded and gives nothing |
| A code sign-in without any purchase | An account without access that can buy Chill inside; no trial |
| The webhook and the sign-up at the same moment | Both take one lock on the address: the purchase waits before the account looks, or finds the account |

An account is given only to whoever proves its address by the code: no route signs anybody in from the cookie or from
Paddle's answer. The code route answers the same for known and unknown addresses. The status route tells the browser with
the cookie the address masked, and nobody else anything.

### 3.1 Two tills

[ADR 0113](../adr/0113-two-tills.md). The site decides where one pays: the server's answer to a checkout names it, and the
page opens that till's form in the same place (`billing/dodo.ts` tells Dodo's events in Paddle's words).

**At Dodo:** a checkout is a row (`billing_dodo_checkout`: for whom, what, how much) and then a session with that row's id in
its metadata. `payment.succeeded` brings the id back with the payer's address, so nobody has to be asked. The first payment
of a checkout is its payment; a second one is handled as any second payment. Every case of the table above is tested at both
tills.

**Amounts.** Chill and the year are products at their prices. The Lifetime and the upgrade are one product whose price the
server sets on the session, in cents. What was paid is compared with what was asked.

**Money back.** `refund.succeeded` in full, and a dispute lost or accepted, take back what that payment gave; an open
dispute and a partial refund take nothing. A refund that overtakes its payment is remembered.

**Receipts.** `GET /api/billing/receipts` names the tills an account paid at; the portal of each shows its invoices. Dodo's
portal opens only when the payment's address is the account's: else it would show somebody else's payments, and support
sends the receipt.

**When the card is refused** Dodo's form says nothing, so the paywall does.

**The old Chill Planner server** may run beside this one: each has its own products and its own webhook with its own secret,
and both take the events of the other's sales for somebody else's (deploy/AGENTS.md).

## 4. Not here

The Chill landing itself (its own change), pages of its own for privacy, terms and refund (until `web/chill/privacy/` and the rest exist, todopia's
answer there), the converter of the old Chill Planner's accounts, and anything in the real
Paddle, Dodo, DNS or mail accounts.
