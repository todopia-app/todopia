# ADR 0093 — The Lifetime offer's chunk, and the billing bar's budget

- **Status:** Proposed (2026-12-23). Amends the "billing bar" limit in `web/.size-limit.json`
  ([ADR 0065](0065-shell-budget-billing.md)).

## Context

A trial account sees one small card with the Lifetime price, once: when it comes back on a later day, or right after its
first import (owner, 2026-12-23). Written into the billing bar's chunk, which every trial loads on every start, it took the
bar from its limit of 2.6 KB to 3.69 KB.

## Decision

- The card is a lazy chunk of its own, "billing offer" (1.72 KB, limit 2 KB), fetched only for an account that has not seen
  it. The bar keeps its host.
- What only the lazy screens use (`money`, `paidAccess`) leaves the bar for the billing client's chunk.
- The bar then measures 2.60 KB, at its limit to the byte, where a changed chunk name can tip it. The limit becomes 2.7 KB.

## Consequences

- About 0.1 KB of headroom in the bar. The app shell and the other budgets are unchanged and pass.
