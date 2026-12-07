# ADR 0067 — The app shell budget is 199.5 KB gz (the welcome tour waits for the first catch-up)

- **Status:** Accepted (the owner's yes, 2026-12-07: "Да, подними до 199.5"; the limit in `web/.size-limit.json` is
  199.5 KB). Amends [ADR 0065](0065-shell-budget-billing.md) (199 KB) and §12.1 of the
  [foundation design](../specs/2026-11-11-foundation-design.md) (the "App shell JS" row).
- **Context:** the flaky e2e "a new account sees the tour once: Skip tour closes it for good", found on the CI of
  todopia-app/todopia#16 and #19.

## Context

Skip tour runs `onboarding.done`. The server acknowledges it and the outbox entry leaves IndexedDB at once, while the
cursor waits for the delta. A reload in between hydrates the settings row from before the flag (the sync engine's
documented known gap, `web/src/lib/sync/AGENTS.md`), and the welcome tour's auto-open rule fired on it: a closed tour
came back and stayed. Locally the e2e failed 3 of 30 runs with the old rule.

The fix is in the shell, where the rule's state is gathered: `Shell` remembers the engine that has been `synced` once
in this mount, and `shouldAutoOpenTour` needs `caughtUp`. With it the e2e passed 60 of 60. It cannot be a lazy chunk:
the decision to load the tour's chunk is the thing being fixed.

Measured with `size-limit` after `pnpm build`:

| Step | App shell |
|---|---|
| `main` (`6d26a04a`, ADR 0065) | 198.99 KB |
| the fix as first written (its own `$state` and `$effect`) | 199.06 KB |
| the fix in fewer bytes (a plain variable set in the tour's existing effect) | **199.04 KB** (0.04 KB over 199 KB) |

Folding the catch-up into `settingsLoaded` saved another 0.01 KB and still did not fit, at the cost of a rule that no
longer names what it waits for.

## Decision

1. **The app shell budget is 199.5 KB gz** (`web/.size-limit.json` "app shell"), enforced by `make check` as before.
2. **The lazy-chunk discipline stays** (ADRs 0019 to 0066, unchanged).

## Consequences

- About 0.46 KB of shell headroom. The next feature that touches the shell beyond that needs cuts or its own ADR.
- `main` had 0.01 KB of headroom: any shell fix, however small, would have needed this ADR.
