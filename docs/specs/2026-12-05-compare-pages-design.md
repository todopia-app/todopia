# Compare pages — design (2026-12-05)

Status: built on `claude/eager-ellis-b7f2c2`, the look approved by the owner on localhost (2026-12-05). They go live
only with the public repository (below).

## Why

The growth strategy ([2026-12-04-growth-strategy-design.md](2026-12-04-growth-strategy-design.md) §5.2) makes compare
pages the feeders of search and GEO (AI answers): someone asks for a "TickTick alternative", an engine or a chatbot
finds an honest, sourced page and links it. On the owner's earlier site, AI referrals brought steady traffic. The
owner's indexing rule waits on these pages: no sitemap and no Bing until they (and a blog) exist. Adding the sitemap
and submitting to search engines is the owner's step, not part of this work.

## The pages

- `/vs/ticktick`, `/vs/todoist`, `/vs/sunsama`, `/vs/akiflow`, `/vs/motion`, `/vs/morgen`: one page per competitor.
- `/alternatives`: the index. It shows a card per comparison, one table (price, lifetime option, open source) for all
  seven apps, and the open-source section.

Each comparison is short and in the landing's style: show, don't tell; the eyebrow over an h2; the landing's tokens
and type. The sections run in this order:

1. **The hero.** The h1 is "The open-source X alternative", in two tones. One line under it, [Start free trial] and
   [Try the demo], "Free for 14 days, no card.", then the demo's week (`life-week`; the phone picture on a phone).
2. **The side-by-side table.** A row per question, with todopia's answer beside theirs. A mark (✓, ◐, —) is shown, and
   its word is read aloud. Every competitor cell carries numbered source links.
3. **See it.** Two loops of the demo, chosen per competitor from the landing's feature loops.
4. **Import** (TickTick only). The import loop, "4,577 tasks in 1.5 seconds." and [Import from TickTick].
5. **Open source, "Yours to keep".** The strategy's guarantee ("even if todopia disappears, the code stays yours"), three
   facts (the code is open, self-host for free, or let us run it), and the self-host command from
   `selfhost/README.md`.
6. **Fair is fair, "When X is the better pick".** Three things the competitor does better. Being honest earns a cold
   visitor's trust, and it is what an AI answer quotes.
7. **Price.** Two cards of the same shape: todopia Pro ($48 a year, $5.99 a month, or Lifetime Pro from $49) and theirs.
   The headline is arithmetic that the tests check ("Under a quarter of Sunsama's price").
8. **The closing call**, then the sources (numbered, each with its URL and the day it was read), and links to the other
   comparisons.

### Head-to-head pages (2026-12-11)

`/vs/ticktick-vs-todoist` compares two other apps for someone choosing between them ("ticktick vs todoist" and
"todoist vs ticktick": 720 searches a month each in the US, difficulty 0–11; the owner's keyword research of
2026-12-11). The owner chose an honest comparison of the two, with todopia as the third option below it, over a
three-column table from the top: the visitor came for a verdict, and a page that reads as an ad loses their trust and
the AI answers that quote it.

1. **The hero.** The eyebrow "Comparison", the h1 "TickTick vs Todoist" over "Which one fits you?" (two tones), one
   line on how it was made (both apps' own pages, with sources). No buttons and no todopia picture: the page is
   about the two apps until section 5.
2. **The verdict, "Which one to pick".** Two cards, "Pick TickTick if…" and "Pick Todoist if…", three reasons each,
   every reason cited.
3. **The side-by-side table,** TickTick's column and Todoist's. Rows both apps' pages already state (price, free plan,
   lifetime option, open source, the hourly calendar, your calendar beside tasks, apps, themes) are read from the two
   `/vs/<slug>` pages, so a fact stays written once. The rows only this page has (habits, Pomodoro, Eisenhower matrix,
   sharing, natural-language dates) are its own, under the same honesty rules. A row is shown only when both columns
   can be filled.
4. **Price.** Their two plans side by side (TickTick Premium, Todoist Pro); the headline is arithmetic the tests check.
5. **The third option, "Neither? Put your tasks on your calendar".** todopia in three facts from `TODOPIA.cells`
   (every task on an hourly calendar on every plan, the TickTick import, open source), one loop of the demo, its price,
   [Start free trial] and [Try the demo], and links to `/vs/ticktick` and `/vs/todoist`.
6. **The sources** (both apps' sources in one numbered list) and the links to the other comparisons.

The slug lives under `/vs/` so the Vite inputs, the dev middleware and both Caddyfiles serve it unchanged. Every page's
"More comparisons" and the `/alternatives` cards link it. The index's table stays one row per app.

## Honesty rules

- **Every claim about a competitor comes from its own pages:** pricing, help center, downloads, or its app store
  listing. Third-party reviews never count. Six research passes read them on 2026-12-05. The facts and their sources
  live in `web/scripts/compare/pages.mjs`.
- **A fact no official page confirmed is not on a page.** Two examples:
  - TickTick's and Motion's offline support: neither confirms nor denies it, so their pages have no offline row.
  - Motion's per-person price is read from the data embedded in its pricing page, which shows team seats by default.
    The page says "for one person".
- **An absence nobody can link to says how it was checked.** TickTick's "No source code published" has no source to
  cite. Its cell explains the check in `unsourced` instead: a GitHub search found only third-party clients.
- **todopia's own column claims only what ships:**
  - no free plan (14 days, then read-only);
  - Google Calendar read-only;
  - phone apps "on the way";
  - no AI scheduling.
- **The prices are tested against the landing's** (the Pro row) and against the ladder's first step (`LADDER.start`).
- **An absence on a head-to-head page** (Todoist has no habit tracker) is said only after reading the app's plans and
  its features help index, and its cell cites those pages.
- **Re-check before relying on them.** Prices change. Change a competitor's `checked` date only after reading its pages
  again.

## Built how

- **Generated, committed static HTML.** `web/scripts/compare/render.mjs` is pure: it turns the facts into pages.
  `generate.mjs` writes `web/vs/<slug>/index.html` and `web/alternatives/index.html`. `compare.test.ts` fails while a
  committed page differs from what the generator makes, so seven pages share one template and one todopia column.
  Hand-written pages were rejected, because seven copies of one template drift. A Vite plugin that renders at build
  time was rejected too: it is machinery the legal pages showed is not needed.
- **Vite** takes `alternatives/index.html` and every `vs/*/index.html` as inputs. In dev and preview, a middleware
  serves a folder's `index.html` at its path without a slash, as Caddy does, instead of the landing.
- **One stylesheet,** `src/landing/compare.css`, which `@import`s `landing.css`. It has its own `compare` chunk, like
  `legal.css`.
- **One small script,** `src/landing/compare.ts`. It runs the landing's `stats.ts` (the visit's pageview and touch) and
  `loops.ts` (loops near the screen). Two shared chunks make sure no compare page or landing loads the app's `ui-*`
  chunk:
  - `page-scripts`: these modules and the compare entry, 1 KB budget;
  - `tracker`: `lib/stats`, kept apart because the app loads it too.
- **Caddy:** the default `try_files {path} {path}/index.html` serves the pages. `/alternatives` and `/vs/*` are
  revalidated on every visit (`no-cache`, because their facts change). An unknown `/vs/x` is a 404. The self-host
  Caddyfile redirects them to `/app/`, as it does the landing.

## UTM and the funnel

- **The pages' links into the app carry no UTM tag of their own.** A tag in the link would replace the visit's real
  source: a visitor from Google would count as coming from the compare page, and the funnel would lose the channel.
  Instead, `stats.ts` adds the visit's own touch (its UTM tags, or `ref=<the search engine>`) to every app link. Umami
  sees the compare page as the pageview path, so a session's journey still shows which page converted.
- **Links we post to the compare pages** (a Reddit answer, AlternativeTo) carry UTM tags like every other link:
  [docs/growth/links.md](../growth/links.md) "Compare pages".

## Before they go live

- **The public repository must exist first.** The pages say "open source" and link
  `github.com/todopia-app/todopia`, which answers 404 until the open-source release
  ([2026-12-04-open-source-release-design.md](2026-12-04-open-source-release-design.md)). Deploy them with that
  release or after it, never before.
- **Indexing waits for the owner:** the sitemap, Search Console's sitemap, and Bing. `compare.test.ts` asserts that no
  sitemap exists and `robots.txt` names none.

## Tests

- `web/scripts/compare/compare.test.ts` checks:
  - the committed pages equal the generator's output;
  - one module script, no inline script or style, and the canonical address;
  - no UTM on app links;
  - the cross-links between pages;
  - no sitemap;
  - per competitor: every claim cited, every source used, https URLs, a real `checked` date, the price row agreeing
    with the price card, and the headline's arithmetic;
  - todopia's prices against the landing and the ladder, and the self-host command against `selfhost/README.md`.
- `web/e2e/compare.spec.ts` checks, on the built pages:
  - a UTM visit's pageview, and the tag carried into sign-up;
  - a search engine's referrer carried as `ref`;
  - loops on, no `ui-*` chunk loaded;
  - every card of the index opening its page.
- `deploy/test-caddy.sh` checks each page: 200 with and without the slash, `text/html`, `no-cache`, the CSP, and a 404
  for an unknown comparison.
