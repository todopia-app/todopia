# ADR 0113 — Two tills: the site decides who is paid

- **Status:** Accepted (owner, 2027-01-01). Amends [ADR 0111](0111-two-sites.md) and, for the second site,
  [ADR 0064](0064-access-and-billing.md).
- **Context:** todopia sells through Paddle. Chill Planner has sold through Dodo Payments before it became a site of this
  server, and keeps it. [Spec](../specs/2027-01-01-two-levels-two-sites-design.md) §3.1.

## Decision

1. **The site decides the till** (`site.Site.Till`): everything bought on Chill Planner's pages is paid at Dodo, everything
   on todopia's at Paddle. Accounts, levels and access know nothing of it; a person may own things from both.
2. **One set of rules, two readers.** What an account may buy and for how much (`orderOf`), what a payment gives
   (`paidEffects`), what its refund takes (`backEffects`) and the purchase without an account (`guest.go`) are shared. Each
   till only turns its own events into the same three things: a sale, money back, nothing. There is no provider
   interface: the two open a checkout differently (a transaction and a token; a session and an address), and a common
   type would be as wide as both.
3. **An id is one only together with its provider.** Every stored event, purchase, purchase without an account, opened
   Lifetime checkout and refund has a `provider` in its key. The columns keep their first name,
   `paddle_transaction_id`; a rename would touch every query and bring nothing.
4. **Dodo's metadata is not trusted.** A checkout is a row of ours, written before Dodo hears of it; Dodo carries its id and
   brings it back. What was bought, for whom and for how much is what the row says. A payment of less, in another currency
   or for another product grants nothing and is logged.
5. **The server sets the changing price** (the founding ladder, the upgrade's difference) on a "pay what you want" product,
   in cents, per session. Dodo shows no field for it and refuses one below the product's minimum.
6. **The till is checked when the server starts:** three products, in dollars, the tax inside, no discount, our prices. A
   difference shuts it. Dodo charges what its product costs, not what our page says.
7. **Live is said by name** (`TP_DODO_MODE=live`), refuses a test key, and is the only mode of production.

## Consequences

- The ladder counts the seats sold at both tills. Two people who opened the last seat at once both get it, as at Paddle:
  who paid the price shown is not turned away.
- Dodo's business sells other products too, and every webhook of it gets their events. They are acknowledged; their payments
  are not kept at all, and of a refund only its ids and its sum, because its payment may be ours and still on its way.
- No event of Dodo's is stored as it came: only ids and sums. A missed one is read from Dodo's API (`worker dodo-payments`).
- The receipts are where the money went: Settings → Plan asks the server which tills an account paid at.
- Each site's Content-Security-Policy has the hosts of its own till alone.
- Without `TP_DODO_*` Chill Planner sells nothing, and its new accounts start with the trial.
