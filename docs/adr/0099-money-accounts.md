# ADR 0099 — Accounts are records, balances are worked out, rates come through the server

- **Status:** accepted 2027-01-01 (the design approved by the owner; the rules are the agent's call and his to change).
- **Context:** [accounts design](../specs/2027-01-01-money-accounts-design.md); extends [ADR 0096](0096-life-records.md).

## Decision

1. Two collections join `life_record`: `accounts` and `moves` (checks, income, transfers); a spend may say which account it left
   and how much of that account's money. Nothing else changes on the wire. An older client leaves unknown collections alone.
2. **No balance is stored.** It is the latest check and what was written down after it (`life/domain/accounts.ts`), ordered by
   day, moment and id, so that every device shows one sum. What a check found missing is worked out too, and counts as spending.
3. A sum in the main currency is fixed when it is written (`Spend.amt`, the `rate` of a check): past months do not move with the
   rates.
4. **Exchange rates are asked for by the server** (Frankfurter, `platform/rates`), one table for everybody, and by the device of
   the server at most twice a day. No rate is shown as no rate, an old one with its date; a person's own rate goes first.

5. **The past stands still** (added 2027-01-01): a month that is over is counted in the rates of its last day, and under the limits of
   then, which the budget's own record keeps by the month they began in (`since`). An account that was used is closed (`closed`), never
   erased, and a category marked (`gone`): what was spent keeps its names. All three are optional fields an older client carries along.

## Rejected

- A stored balance that every expense changes: two offline devices would overwrite each other's (the conflict unit is a record).
- A record for every month's limit: a limit changed on two devices in two months would survive whole, at the price of a collection that
  grows by itself. The budget's record is the conflict unit already.
- The browser asking the source: a third party would learn who counts which money, and a page would depend on it.

## Consequences

- The server (migration 00065, the list in `planner/liferecord`) goes live before the web app: an older one refuses both
  collections, and the client takes the change back.
