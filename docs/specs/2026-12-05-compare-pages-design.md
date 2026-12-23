# Compare pages — design (2026-12-05)

Status: built on `claude/eager-ellis-b7f2c2`, the look approved by the owner on localhost (2026-12-05). They go live
only with the public repository (below).

## Why

The growth strategy ([2026-12-04-growth-strategy-design.md](2026-12-04-growth-strategy-design.md) §5.2) makes compare
pages the feeders of search and GEO (AI answers): someone asks for a "TickTick alternative", an engine or a chatbot
finds an honest, sourced page and links it. On the owner's earlier site, AI referrals brought steady traffic. The
owner's old indexing rule (no sitemap and no Bing until these pages and a blog exist) came from that earlier site. He
lifted it on 2026-12-12: the landing and these pages are opened to search engines now, without waiting for a blog
("Indexing", below).

## The pages

- `/vs/ticktick`, `/vs/todoist`, `/vs/microsoft-to-do` (2026-12-20), `/vs/sunsama`, `/vs/akiflow`, `/vs/motion`, `/vs/morgen`, `/vs/things-3` (2026-12-23): one page per competitor.
- Head-to-heads of two other apps: `/vs/ticktick-vs-todoist`, `/vs/sunsama-vs-akiflow` and `/vs/todoist-vs-microsoft-to-do` (both 2026-12-23).
- `/alternatives`: the index. It says in six short answers who should pick which app, shows a card per comparison, one table (price,
  lifetime option, open source) for every app, and the open-source section.

Each comparison is short and in the landing's style: show, don't tell; the eyebrow over an h2; the landing's tokens
and type. The sections run in this order:

1. **The hero.** The h1 is "The open-source X alternative", in two tones. Under it two or three sentences that answer the visit: who should switch,
   who should stay, and what both cost, with sources ("The audit", below). Then [Start free trial] and [Lifetime Pro from $49], "Free for 14 days, no card.", then **the live demo** ("The live demo", below).
2. **The side-by-side table.** A row per question, with todopia's answer beside theirs. A mark (✓, ◐, —) is shown, and
   its word is read aloud. Every competitor cell carries numbered source links.
3. **Moving from X** (`detail`). Four short texts only this page can have: whether the tasks can be brought, what stays
   behind, what changes in the day. For TickTick and Todoist it ends in the import's button.
4. **Open source, "Yours to keep".** Two plain sentences (the code stays yours even if todopia disappears; run it
   yourself for free) and a link to GitHub. No terminal commands: the reader is a buyer (owner 2026-12-23).
5. **Fair is fair, "When X is the better pick".** Three things the competitor does better. Being honest earns a cold
   visitor's trust, and it is what an AI answer quotes.
6. **Price.** Two cards of the same shape: todopia Pro ($48 a year, $5.99 a month, or Lifetime Pro from $49) and theirs.
   The headline is arithmetic that the tests check ("Under a quarter of Sunsama's price").
7. **The closing call**, then the foot (below).

### The foot (2026-12-23)

The owner: the foot looked made for search engines only. It keeps every word and link in the HTML, for a person:

- **Sources** are a native `<details>`, closed to one line ("8 pages, read on 5 December 2026"). They open without a
  script; `compare.ts` opens them for a footnote's number and a "Sources" link in browsers that do not do it themselves.
- **More comparisons** are cards: the app's icon, the pair's name and one line of the app's own facts (`line` in
  `pages.mjs` and `guides.mjs`; a price in it is tested against the page's). The whole card is one link.
- **The icons** (`scripts/compare/app-icons.mjs`) are the import marks of `src/lib/imports/marks`, inlined, and the makers' own app
  icons (`public/landing/apps`, 80 px WebP), each from the maker's App Store listing or site, its address in `ICON_SOURCES`. We serve
  them ourselves. Google's and Apple's rules ask for a written permission, so Google Calendar and Apple Reminders have their first
  letter on a plain tile, never a drawn imitation. OmniFocus's maker asks for a trademark line: it stands with the guide's sources.
- **The prices' own page is linked in plain sight,** in the one line under the table and under the price ("its prices from
  sunsama.com/pricing, read on 5 December 2026. All sources"), so trust does not wait for the fold. The guides' tables say it too (`from`).

### The live demo (2026-12-20)

The owner's decision: no pictures or loops on these pages; the landing's live demo instead, adapted to each page. It is
the landing's own window (`[data-features]` in `index.html`, run by `src/landing/features.ts`) without its stars, with
four or five tabs of its nine. Plan is always first (its picture stands in until the app is there); second is why this
page's visitor came:

| Page | Tabs after Plan |
| --- | --- |
| TickTick | TickTick import, Goals, Covers, Shortcuts |
| Todoist | Todoist import, Goals, Covers, Shortcuts |
| Microsoft To Do | Tasks, Covers, Goals |
| Sunsama | Google Calendar, Goals, Tasks |
| Akiflow | Shortcuts, Google Calendar, Tasks |
| Motion | Goals, Google Calendar, Shortcuts |
| Morgen | Google Calendar, Weather, Covers |
| TickTick vs Todoist (section 5, the third option) | TickTick import, Todoist import, Goals, Shortcuts |
| `/alternatives` | Goals, Covers, Shortcuts |

The second button is Lifetime Pro, not "Try the demo": the demo is right below it. On a head-to-head page the app loads
only once the reader is a screen away from it.

### Microsoft To Do (2026-12-20)

Microsoft retires the To Do apps on June 30, 2027 (its Planner blog of 2026-11-18 and its support article), and personal
accounts get no replacement. The page follows the same order with two differences:

- **A news section above the table** (`news` in `pages.mjs`): three facts in Microsoft's own terms, each cited, then how to
  bring the tasks. The limits it keeps: the *apps* retire, the service and its APIs later; the date deletes nothing; work
  and school accounts have Planner. Never "Microsoft shuts To Do down" or "your tasks will be deleted".
- **Their app is free,** so the price card says "Free" and the headline makes no comparison.

There is no import from To Do: Microsoft has promised an export and published no format. Until then the page offers a
letter to hello@todopia.app. **When Microsoft publishes the format:** re-read both pages, move `checked`, build the reader
(`server/internal/imports`), and change `news.moving`.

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
   (every task on an hourly calendar on every plan, the TickTick import, open source), the live demo, its price,
   [Start free trial] and [Lifetime Pro from $49], and links to `/vs/ticktick` and `/vs/todoist`.
6. **The sources** (both apps' sources in one numbered list) and the links to the other comparisons.

The slug lives under `/vs/` so the Vite inputs, the dev middleware and both Caddyfiles serve it unchanged. Every page's
"More comparisons" and the `/alternatives` cards link it. The index's table stays one row per app.

### The audit (2026-12-23)

The pages shared a template and little on them was their own. Every source was read again, and:

- **The first lines answer.** `lead` names who should switch, who should stay and both prices. A price in a page's text is
  one of its price card or table (`compare.test.ts`).
- **`detail` is the page's own part**, and no text of it is on two pages (tested). What an import brings is written from the
  import's code and specs, never from what we wish it did.
- **`lead`, `detail` and `better` cite inline** (`{id}`), in the guides' notation; so "When X is the better pick" has sources too.
- **Titles start with what people type** and fit a result (under 60 characters; a description at most 165).
- **An offer with an end date says its dates** (Morgen's New Year price, to 14 February 2027): take it off after that day.
- **A new page needs a question people ask**, something true that only it can say, and results that don't answer it yet. Google's
  spam policies name scaled thin pages, so a page that would only fill the template is not made.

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
- **The live demo's window is cut out of `index.html`** by `scripts/compare/window.mjs`, with the page's `scenes`
  (`pages.mjs`), so it is written once. A change to it there means running `generate.mjs` again; `compare.test.ts` fails until then.
- **One small script,** `src/landing/compare.ts`. It runs the landing's `stats.ts` (the visit's pageview and touch) and
  brings `features.ts` (the live demo). Shared chunks make sure no compare page or landing loads the app's `ui-*`
  chunk outside the demo's frame:
  - `page-scripts`: `stats.ts`, `loops.ts`, `founding-live.ts` with its ladder (the landing's own; the guides show Lifetime's live price) and the compare entry, 2 KB budget;
  - `landing-demo`: `features.ts` and what it uses, 5 KB budget, so a compare page never loads the landing's mascot;
  - `tracker`: `lib/stats`, kept apart because the app loads it too.
- **Caddy:** the default `try_files {path} {path}/index.html` serves the pages. `/alternatives` and `/vs/*` are
  revalidated on every visit (`no-cache`, because their facts change), and so are `/robots.txt` and `/sitemap.xml`. An
  unknown `/vs/x` is a 404. The self-host Caddyfile redirects the pages to `/app/`, as it does the landing.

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
- **Indexing is open** (2026-12-12, "Indexing" below). Submitting the sitemap to Search Console and Bing stays the
  owner's step (the list there).

## Indexing

The owner's decision of 2026-12-12: index now, the landing and the compare pages. A sitemap and robots.txt, no
`noindex` anywhere a page is meant for search.

- **The sitemap is generated, never a hand-kept list.** `web/scripts/compare/sitemap.mjs` makes `web/public/sitemap.xml`
  (Vite copies `public/` to the build's root), and `generate.mjs` writes it with the pages. It lists `/` (`HAND_WRITTEN`)
  and every page `renderAll` writes: `/alternatives` and each `/vs/<slug>`, the head-to-head ones too. **A page the
  generator starts to write is in the sitemap with no list to edit**: the Todoist pricing page and the best-planner-apps
  list enter it the day their files do. Only `loc` and `lastmod`; Google ignores `changefreq` and `priority`.
- **`lastmod` is the day the page's facts were checked** (`checked`): a comparison's own, the index's the newest of
  them. The landing has no such day, so no `lastmod`: a date that is not known is left out, never made up (Google
  discounts a `lastmod` that proves wrong). Re-reading a competitor's pages and moving its `checked` date therefore
  moves its `lastmod`.
- **What stays out:** the app (`/app/`, robots.txt) and the legal pages (`/privacy`, `/terms`, `/refund`: sellers and
  reviewers link to them, nobody searches for them; they stay crawlable and carry no `noindex`). There is no pricing
  page of its own: prices are the landing's `#pricing`. The test below makes a new page place itself: an `index.html` of
  the build that is neither in the sitemap nor in `NOT_FOR_SEARCH` fails it.
- **robots.txt** names the sitemap (`Sitemap: https://todopia.app/sitemap.xml`) and blocks `/app/`, `/api/`, `/sync/` and
  the social posts' tracked short links `/try/`, `/go/` and `/lifetime/` (redirects, not content). `/app/demo` is allowed, so a
  crawler renders the landing's framed demo; Caddy sends `X-Robots-Tag: noindex` for it, so the frame is not a page in
  the results.
- **Every page in the sitemap** has one canonical equal to its own address, one title, one description, no `noindex`
  (meta or otherwise), and a title and description no other page shares.
- **The self-host never advertises the cloud.** The build's `robots.txt` and `sitemap.xml` name todopia.app, so
  `selfhost/Caddyfile` answers its own (`Disallow: /`, no sitemap: a 404). Its landing, legal and compare pages
  already redirect to `/app/`, so the cloud's canonicals are never served from another domain.
- **Caddy serves the sitemap as `text/xml; charset=utf-8`** (Go's table for `.xml`), which Google and Bing accept; nothing
  overrides it. Both files are `no-cache`.

### The owner's steps, once the release is deployed

1. Google Search Console, property `todopia.app` (the domain is verified there, for OAuth): Indexing → Sitemaps → "Add a
   new sitemap" → `sitemap.xml` → Submit. The status reads "Success" with 11 discovered pages, within hours to a day.
2. URL Inspection (the bar on top) → paste a URL → "Request indexing". The key URLs, the landing and the index first:
   `/`, `/alternatives`, `/vs/ticktick`, `/vs/todoist`, `/vs/microsoft-to-do`, `/vs/sunsama`, `/vs/akiflow`, `/vs/motion`, `/vs/morgen`, and
   `/vs/ticktick-vs-todoist` (Search Console limits requests per day, about ten: these ten fit). Each is on
   `https://todopia.app`.
3. Optional, Bing Webmaster Tools: Import from Google Search Console (one click: it brings the site and its
   sitemap). Bing's index also feeds DuckDuckGo, Ecosia and several AI answers.

## Guides (2026-12-23)

People also search for things no comparison answers. `/guides/<slug>` answers them, from the same generator:

- `/guides/ticktick-pricing`: what TickTick costs, what the free plan leaves out, monthly against yearly, whether Premium
  is worth it, and the cost over 1, 3 and 5 years beside todopia's.
- `/guides/planner-apps-without-subscription`: planners bought once, free or self-hosted, competitors included where they
  are the better pick.

The first two sentences answer the query, and the title starts with it (under 60 characters). The page says that the makers of
todopia wrote it. Every claim about another app is cited from its maker's pages or its store listing (an old price from an
archived copy of the maker's own page); a fact not confirmed there is left out, and no page claims that anybody tested an
app. Lifetime's price is filled from the server's offer, as on the landing. No structured data, as on the comparisons.

## Tests

- `web/scripts/compare/compare.test.ts` checks:
  - the committed pages equal the generator's output;
  - one module script, no inline script or style, and the canonical address;
  - no UTM on app links;
  - the cross-links between pages;
  - per competitor: every claim cited, every source used, https URLs, a real `checked` date, the price row agreeing
    with the price card, and the headline's arithmetic;
  - the live demo: each page's own tabs, all of them the landing's, the first one open; no recording on any page;
  - the foot: a card per page with its icon and line, the sources folded, every footnote's source among them;
  - todopia's prices against the landing and the ladder.
- `web/e2e/compare.spec.ts` checks, on the built pages:
  - a UTM visit's pageview, and the tag carried into sign-up;
  - a search engine's referrer carried as `ref`;
  - no `ui-*` chunk loaded by the page itself;
  - the live demo is the real app, a picked tab plays, and a head-to-head loads it only near the third option;
  - every card of the index opening its page.
- `web/scripts/compare/sitemap.test.ts` checks the indexing ("Indexing" above):
  - the committed `sitemap.xml` equals the generator's output, lists exactly `/` and the generated pages by their
    canonical addresses, and is valid sitemap XML;
  - a page the generator starts to write is listed with no list to edit; `lastmod` is the `checked` day (none for `/`);
  - every `index.html` of the build is in the sitemap or in `NOT_FOR_SEARCH`;
  - each listed page: its own canonical, a title, a description, no `noindex`, nothing shared with another;
  - `robots.txt`: the one `Sitemap:` line, `/app/`, `/api/`, `/sync/` blocked, `/app/demo` allowed, none of the listed
    pages blocked;
  - the Caddyfiles: the self-host's own robots.txt and 404 sitemap, production's `no-cache` and the demo's `noindex`.
- `deploy/test-caddy.sh` checks each page: 200 with and without the slash, `text/html`, `no-cache`, the CSP, and a 404
  for an unknown comparison; robots.txt and the sitemap (types, `no-cache`, every listed address answers 200 with no
  `X-Robots-Tag`), and the demo's `noindex`. `scripts/oss/test-selfhost.sh` checks the self-host's robots.txt and 404 sitemap.
