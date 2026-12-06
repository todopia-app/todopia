# platform/ratelimit

- **What:** keyed in-memory token buckets on an injected clock (spec M1b §3.4). `Rule{Name, Burst, Per}` refills `Burst` tokens evenly over `Per`; a `Check` is a `Rule` applied to a key (IP, email, ...).
- **Layer:** 1 (platform).
- **May import:** standard library only.
- **Must not import:** any other `todopia/server/internal/...` block.
- **API:** `New(now)`, `Allow(checks...)` (all-or-nothing consume; on denial returns the longest wait, for `Retry-After`), `Has(check)` (no consume, no side effect), `Refund(checks...)` (+1 token, capped at `Burst`; used when a send fails after the budget was spent).
- **Invariants:** a bucket is identified by `(Rule.Name, Key)`, so a rule's `Name` must be unique per limit and its `Burst`/`Per` constant. Time comes only from the injected `now`; tests drive a fake clock. A missing bucket is a full one.
- **Non-obvious:** buckets idle for 1 h **and full again** are swept lazily inside `Allow`, at most once a minute — no goroutine. A dropped bucket is a full one, so sweeping never changes a decision; a rule slower than an hour (the burned-code cap, 3 / 24 h) keeps its bucket until it has refilled (each bucket remembers its `Rule` for this check). State is per process: correct for the single instance, a second instance is the ADR 0002 risk.
