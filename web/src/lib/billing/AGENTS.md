# billing/

**What it is:** The browser side of billing (spec `docs/specs/2026-12-04-billing-design.md` §5.4, §5.5; ADR 0064):
`api.ts` `createBillingApi()` (the server's `GET /api/billing/offer`, `GET /api/billing/upgrade` (what the full version costs an account with Chill, ADR 0110), `POST /api/billing/checkout {product}`; `receipts()` and `portal(till)`, who has the account's receipts and its page there, ADR 0113; the
server's switch, cancel and resume routes serve the subscriptions sold before ADR 0088 and have no client,
owner 2026-12-22); never throws: a `BillingResult` with the server's code — `has_lifetime`,
`has_subscription`, `lifetime_closed`, `contact_support`, `plan_retired`, `pass_ahead`, `bad_product`, `forbidden_origin`, `rate_limited` — or `unauthenticated`, `unavailable` (404: billing
off), `server`, `network`), `paddle.ts` (`loadPaddle(token, env)`: Paddle.js v2 injected once from `PADDLE_JS_URL`
(`https://cdn.paddle.com/paddle/v2/paddle.js`, or `VITE_PADDLE_JS_URL` for a build that needs another, ruling R3),
`Environment.set` + `Initialize` once per token with one event callback; `openCheckout(paddle, transactionId, email, onEvent, {dark, locale})`: Paddle's **inline** checkout on the server's
transaction (billing UI polish: `displayMode: "inline"`, `frameTarget` = `FRAME_TARGET` (`tp-paddle-checkout`, the
element the paywall's checkout view renders), `frameInitialHeight: 450`, `frameStyle` = `FRAME_STYLE` (the same
declarations as the view's sheet: applied where no CSP refuses it, e.g. Vite's dev server, where Paddle.js would
otherwise give the inline frame its full-screen overlay style), `variant: "one-page"`, `theme` light or dark, `locale`
(the page's `lang`, "en"), the e-mail prefilled, `allowLogout: false`; options from
https://developer.paddle.com/paddlejs/methods/paddle-checkout-open and
https://developer.paddle.com/build/checkout/build-branded-inline-checkout); `closeCheckout(paddle)`; events
`checkout.loaded | updated | completed | closed | error`, each with `totalsOf(data)`: `{currency, subtotal, discount,
tax, total, product, interval}` from the event's numbers in major units
(https://developer.paddle.com/paddlejs/general/checkout-loaded), undefined when the data has no totals) and `export.ts` (`buildExport(source, fetchArchive, now)`: the JSON file
`{schema: 1, exportedAt, complete, lists, tasks, tags, taskTags, settings, goals, goalCheckins, attachments}` (goals
added under schema 1, additive: the live goals and those in the trash, read through `trashBatches` / `inBatch` since
the engine's `goals` holds live goals only; every check-in, trashed included), `archivePages(ws, protocol)`,
`exportFileName(now)` = `todopia-export-YYYY-MM-DD.json`, `download(blob, name)`, which revokes the object URL `REVOKE_AFTER_MS` = 10 s after the click: Safari drops a download whose URL is revoked early).
**Layer:** billing/ — rank 2 in `scripts/layers.mjs` (`LAYERS`), beside `sync`, `auth`, `ui`, `push`, `blob`,
`imports`, `calendars`, `mascot`, `weather`.
**May import:** core (the generated protobuf schemas for the export).
**Must not import:** sync, auth, ui, push, blob, imports, calendars, mascot, weather, model, commands, widgets, features,
app, `src/sw/`. The sync protocol version the archive request names is the caller's (`commands/billing-step.ts` passes
`sync/transport`'s `PROTOCOL_VERSION`).
**Invariants:**
- Lazy: the shell imports none of it (`scripts/check-entry.mjs` `billingSources`). `api.ts` is its own chunk
  (`billing-api`), of the paywall's chunk; `paddle.ts` rides the paywall's chunk,
  `export.ts` the step's (`billing-step`).
- Every price shown comes from `offer()` (the server's ladder and the year pass); nothing here computes one.
- **Two tills (ADR 0113):** `session.ts` reads the server's answer, which says whose checkout it is; `dodo.ts` (`loadDodo`, `openDodo`) opens Dodo's form from `dodopayments-checkout`, a chunk of its own, and tells its events in `paddle.ts`'s words, so the paywall and `buyFirst` have one path. `checkout.declined` is Dodo's alone: its form says nothing about a refused card. The form goes dark with the element it stands in while its words stay dark, so `openDodo` puts it on light paper. Only addresses at dodopayments.com are opened.
- Paddle.js loads only when a checkout opens; a failed load is forgotten so the next checkout retries.
- The export reads the store, then the device archive (`archived`, IndexedDB, offline too), then the server's archive
  pages until `next_cursor` is empty (`MAX_PAGES` guards a cursor that never ends). The store's row of a task wins over
  an archive copy. A failed server page is no failed export: `complete: false`, one `console.warn`, and the caller says
  so; a device archive that cannot be read is the same (`complete: false`, the server's pages still read). Attachments
  are metadata only (no bytes, no waveform). Protobuf rows are `toJson` (camelCase, int64 as strings). The conversion
  yields to a macrotask every `YIELD_EVERY` (500) rows (`pause`, injectable) and the JSON has no indentation, so a large
  account's export never freezes the UI.
**Files:** `session.ts`, `dodo.ts` + `dodo.test.ts` (the other till) · `buy-first.ts`, `first.ts` + `first.test.ts` (buying before there is an account, ADR 0111: `buyFirst`, for a landing; `firstPurchase` and `claimPurchase`, for the sign-in screen) · `api.ts` + `api.test.ts` · `paddle.ts` + `paddle.test.ts` (the inline options, the summary, the events) · `export.ts` + `export.test.ts` (shape, archive pages followed, offline).
