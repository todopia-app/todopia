# platform/rates

- **What:** the day's exchange rates for the Money page (ADR 0099): `New(Options{URL, HTTP, Now, Log})`, `Latest(ctx) (Table{Date, Rates}, error)`, `On(ctx, "2026-11-30")` the same for a past day, `Currencies`, `Base` (USD). The source is [Frankfurter](https://frankfurter.dev) v2 (`TP_RATES_URL`, default `https://api.frankfurter.dev/v2/rates`; `off` = none): central banks' daily rates, no key, free for commercial use.
- **Layer:** 1 (platform). **May import:** standard library only. **Must not import:** any other `todopia/server/internal/...` block.
- **Invariants:**
  - Nothing about a person is in the request: the base, our list of currencies, `User-Agent: todopia-rates/1`.
  - One table in memory for everybody. A copy is answered at once whatever its age; older than 12 hours it is refreshed behind the answer, one request at a time, with the source's `ETag` (a `304` keeps it for 12 hours more). Only without any copy does a caller wait, at most 10 s; when that caller leaves, the request goes on for the others.
  - A failure (unreachable, not 200, unreadable, none of our currencies in it) keeps the old copy, is logged at Warn and leaves the source alone for 5 minutes. Without a copy `ErrUnavailable`, without a source `ErrOff`.
  - A past day (`On`) follows the same rules with a copy, a flight and a rest of its own; asked for three days after it or later its table never changes and is never asked for again. `ErrDay` for no day, one ahead (UTC) or more than ten years ago. At most 200 days in memory; any one makes room.
  - The table has our currencies only (the source has crypto too) and no rate more than 10 days behind the newest: a bank that stopped is no rate of today. `Date` is the day of the **oldest** rate in it, so a page never calls a rate newer than it is.
- **Non-obvious:** `Currencies` is the web's list (`web/src/lib/life/domain/currencies.ts`), held together by a test. The source's dates differ by a day or two between currencies and may be tomorrow's. The tests replace the transport and never reach the source.
