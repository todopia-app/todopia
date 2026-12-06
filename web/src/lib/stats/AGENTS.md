# stats/

**What it is:** The first-party tracker of the funnel (spec `docs/specs/2026-12-04-funnel-analytics-design.md` §5.1–§5.3):
`captureTouch` (a page's `utm_*`, or with none its `ref` / external referrer host), `pageTouch` (this page's touch,
captured once), `touchQuery`, `withTouch` (a URL with the touch in its query), `decorateLinks` (the landing's links into
`/app/…` and `/api/auth/oauth/…`, never `/app/demo…`), `appPath` (an app path normalized to `/app/`, `/app/signup`,
`/app/signin` or `/app/demo`), `sendPageview` and `track("demo")`, both one `fetch("/api/e", {keepalive})`.
**Layer:** stats/ — rank 2 in `scripts/layers.mjs` (`LAYERS`), beside `sync`, `auth`, `ui`, `push`, `blob`, `imports`,
`calendars`, `mascot` and `weather`.
**May import:** core (it imports nothing today).
**Must not import:** every other layer, `src/sw/`.
**Invariants:**
- No cookies, no storage: the touch lives in URLs and in `pageTouch`'s memory.
- Never in the shell: its own chunk `tracker-*.js` (`vite.config.ts` group, `.size-limit.json` "tracker", 1 KB), loaded by
  the landing (`src/landing/stats.ts`), the app's lazy `src/app/stats-chunk.ts` and the auth screens' chunk.
- A send never throws and is never retried; a failure is dropped on purpose (analytics, never the user's data).
- Real people only: a browser under automation (`navigator.webdriver`) sends nothing; Umami drops the known bots by their
  User-Agent. A Playwright test or script that stands for a person hides the flag with an init script.
- Nothing but the path, the touch, the referrer, the screen size and the language leaves the page; the server checks it
  again (`api/statsapi`) and adds the signed-in account's channel.
**Non-obvious:**
- `pageTouch` must run before anything rewrites the URL: `features/auth`'s `AuthScreens` calls it at mount (its `go` and
  the OAuth error notice drop the query).
- `Touch` is a type alias, not an interface, so it passes where `auth` takes a plain record (`Attribution`).
