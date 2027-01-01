# ADR 0110 — Access has two levels: the full version and Chill

- **Status:** Accepted (owner approved the two levels 2027-01-01).
- **Context:** [Spec](../specs/2027-01-01-two-levels-two-sites-design.md) §1. Amends
  [ADR 0064](0064-access-and-billing.md) (access was yes or no) and extends [ADR 0088](0088-pay-once.md) (what is sold).

## Decision

1. **Chill is a level of access, not a second product:** everything except calendars from other apps, AI assistants
   (Raycast with them) and imports, bought once for good. Who has access today has the full version.
2. **`Entitlement.full_until`** carries it: the end of the full version where access goes on after it, and `access_until`
   is unset then. The level is derived from the clock, as "expired" is. A separate level field would need a job that flips
   it, or would say the same thing twice; a plan alone would lock old clients out when a year ends.
3. **A full right wins while it runs; its end falls back to Chill.** Connections pause where the server would do their
   work (jobs unclaimed, tools answering a sentence); nothing is disconnected or deleted.
4. **The gate is one function** (`engine.HasFull`) and one answer, `402 full_version`, beside `payment_required`.
5. **The upgrade costs the difference**, worked out by the server from the ladder and the purchase, never by a page.
6. **What was paid is never taken away by a rule:** a Lifetime bought as an upgrade stays when its Chill is refunded; the
   log asks a person.

## Consequences

- Old Android builds, old web tabs and iOS read Chill as access without a change.
- The calendar jobs' SQL says the gate a second time; its test holds it to the same moment.
- A year pass over Chill ends without the pass mails: they say that editing stops, which is not so here.
- The server key at Paddle needs one more permission, Adjustments write, for the refund of a second payment (spec §3).
