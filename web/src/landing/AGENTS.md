# landing/ — what the landing page is for

The page is `web/index.html` + `landing.css` (+ `mascot.ts`, the hero's theme mascot from `src/lib/mascot/` (its own `AGENTS.md`; moved there to be shared with the app's top bar), supporting `data-mascot-lighting="classic" | "soft"` with `"classic"` as the default (owner 2026-11-30: the landing stays Classic; Soft is the app's default only, the demo's seed picks Classic since 2026-12-19) and `"soft"` selecting spherical HDRI studio lighting + soft ring shadows, with lazy Web Audio soundscapes in `lib/mascot/themes/default-sound.ts`, `lib/mascot/themes/oled-sound.ts`, `lib/mascot/themes/christmas-sound.ts`, `lib/mascot/themes/paper-sound.ts`, `lib/mascot/themes/mint-sound.ts`, `lib/mascot/themes/sakura-sound.ts`, `lib/mascot/themes/olive-sound.ts`, `lib/mascot/themes/midnight-sound.ts`, `lib/mascot/themes/espresso-sound.ts`, `lib/mascot/themes/lavender-sound.ts`, `lib/mascot/themes/nordic-sound.ts`, and `lib/mascot/themes/ann-sound.ts`; every theme's `onVisibilityChange(visible)` hook fades out / silences audio whenever the hero mascot scrolls out of the viewport or the tab hides; `swatches.ts` (a plain swatch click also dispatches `tp:take-demo`: `demo-frame.ts` brings the framed demo fully into view with the keyboard focus, owner 2026-11-30, instead of the old scroll back up to the hero; the hero's mascot still takes the theme; `[data-themes-demo-link]` in the Themes section delegates to the matching swatch on desktop), `demo-frame.ts`, which lets the wheel over the window-wide
demo scroll the page until a press inside it (which glides the frame fully into view once it ends; Esc or leaving it hands the wheel back, an Esc that finds a popup, a new task's draft or a text field in use in the demo only closes or cancels it; a cover on touch screens);
and `stats.ts`, the visit's one pageview and
the touch (`utm_*` or `ref`) added to every link into the app and the OAuth start (`lib/stats`, funnel analytics spec
§5.1, §5.3); `founding-live.ts`, which fills the founding
block from the server's offer, see Pricing). All of them are one module bundle in the build: the page has one script. Its pictures and loops
(`public/landing/`: the steps, the moments, the features, the demo's posters and the link preview `og.jpg`) are
recorded from the demo by `scripts/landing-media.mjs`. Specs:
`docs/specs/2026-11-24-landing-design.md`, `docs/specs/2026-11-24-landing-demo-design.md` (ADR 0042), `docs/specs/2026-12-17-landing-redesign-design.md` (v2 below-the-hero redesign).

## Legal pages

`web/privacy/`, `web/terms/` and `web/refund/` (`index.html` each, extra Vite inputs) are static, script-free pages in the
landing's look (`landing.css` + `legal.css`), linked from the landing's footer: what Paddle, Google's OAuth review and the
Play listing link to. The seller block (name, IDNO, address) is the placeholders `{{LEGAL_NAME}}`, `{{LEGAL_IDNO}}` and `{{LEGAL_ADDRESS}}`:
the source is public and the operator's details are not written into it; `deploy/release.sh` fills them into the build from
the gitignored `.env` through `deploy/fill-legal.sh` and refuses to release without them (open-source release spec §2.3);
`legal.test.ts` keeps the pages and the script in step. Caddy answers them through `try_files {path} {path}/index.html` (no redirect to a slash). A change to what the
service collects or where it keeps it is a change to `privacy/index.html` in the same commit.

`web/help/<topic>/` are the help pages the app links to, served and styled as the legal pages but not in the footer and
not in the sitemap (`NOT_FOR_SEARCH`). `help/google-workspace/` is `WORK_ACCOUNT_HELP` (the Calendars window's "Can't
connect a work account?", external calendars spec §9 step 5): what todopia reads and the Workspace admin's steps with
todopia's OAuth client id (the sign-in's Google client; public, it is in every consent URL). A new OAuth client is a
change to this page in the same commit; `help.test.ts` keeps the page and the link in step.

## Compare pages

`/vs/<slug>` (TickTick, Todoist, Microsoft To Do, Sunsama, Akiflow, Motion, Morgen, Things 3), the head-to-heads `/vs/ticktick-vs-todoist`, `/vs/sunsama-vs-akiflow`, `/vs/todoist-vs-microsoft-to-do` (two
other apps compared, todopia the third option below; `HEAD_TO_HEAD` in `pages.mjs`, its shared rows read from both
apps' pages) and `/alternatives` (spec `docs/specs/2026-12-05-compare-pages-design.md`): generated static pages in the
landing's look, committed as `web/vs/<slug>/index.html` and `web/alternatives/index.html`. **Never edit them by hand:** change the facts in
`web/scripts/compare/pages.mjs` (or the template in `render.mjs`) and run `node scripts/compare/generate.mjs`;
`scripts/compare/compare.test.ts` fails while a page differs from the generator's output. A page's own part is its `lead` (who
switches, who stays, both prices) and `detail` (the move from that app); with `better` they cite inline (`{id}`), as the guides do.

- **Every claim about a competitor quotes that competitor's own pages** (pricing, help center, downloads, store
  listings), with its source and the day it was read (`checked`). A fact no official page confirms stays off the page.
  Re-read the pages before changing a `checked` date.
- **todopia's column is written once** (`TODOPIA` in `pages.mjs`), and is tested against the Pro row above and against
  `LADDER.start`. Change the prices here together with the landing.
- **The sheet** is `compare.css`, which `@import`s `landing.css` and has its own `compare` chunk. **The one script** is
  `compare.ts`, which runs `stats.ts` and `founding-live.ts` and brings `features.ts`. `stats.ts`, `founding-live.ts` with `founding-ladder.ts` and the compare entry are the
  `page-scripts` chunk, `features.ts` and what it uses the `landing-demo` chunk (or these pages would load the landing's mascot), and `lib/stats` stays the `tracker` chunk, so neither the compare pages nor the landing load the app's `ui-*`.
- **The live demo in place of pictures (owner 2026-12-20).** Each page has the landing's own window with four or five of its
  tabs: `scenes` in `pages.mjs`, Plan first, then why this visitor came. `scripts/compare/window.mjs` cuts it out of
  `index.html` (by its markers, and it throws when one is gone), so **a change to the window in `index.html` means running
  the generator**. `features.ts` takes its order from the page's tabs. No loops or stills here.
- **The foot (owner 2026-12-23):** the sources are a closed `<details>` that a footnote opens (`compare.ts`; natively without
  it), "More comparisons" are cards with the app's icon and its `line`. Icons: `scripts/compare/app-icons.mjs`: an
  app's own icon is `public/landing/apps/<slug>.webp` (80 px) with the page it was taken from in `ICON_SOURCES`; only from its maker, and
  not where the maker's rules forbid it (Apple, Google: a letter tile). The line under a table and a price links the pricing page.
- **The table's `.mark` is always written under `.versus`:** the demo's tabs have a `.mark` too (another app's logo), and an unscoped rule
  here moved those logos onto the tab before (`e2e/compare.spec.ts` measures the row).
- **App links carry no UTM tag of their own:** `stats.ts` adds the visit's touch, so a search engine's visit keeps its
  channel. Posted links to these pages carry tags (`docs/growth/links.md`).
- **They go live only once `github.com/todopia-app/todopia` is public:** the pages say "open source".
- **Indexing (owner 2026-12-12: index now, the landing and these pages, without waiting for a blog).** `web/public/sitemap.xml`
  is generated with the pages (`scripts/compare/sitemap.mjs`, written by `generate.mjs`): `/` (`HAND_WRITTEN`) and every
  page `renderAll` writes, so **a page the generator writes is in the sitemap with no list to edit**; its `lastmod` is the
  `checked` day of its facts (the index: the newest), the landing has none (a date not known is left out).
  `scripts/compare/sitemap.test.ts` fails while the file is stale, while an `index.html` of the build is neither listed
  nor in `NOT_FOR_SEARCH` (the app and the legal pages), and while a listed page lacks its own canonical, a title or a
  description, carries a `noindex`, or shares a title or description with another. A **hand-written** page meant for
  search goes into `HAND_WRITTEN` (and the sitemap is regenerated), one that is not into `NOT_FOR_SEARCH`.
  `public/robots.txt` names the sitemap and keeps `/app/`, `/api/`, `/sync/` and the posts' short links `/try/`,
  `/go/`, `/lifetime/` out of crawling; `/app/demo` (the landing's frame) stays allowed so the landing renders, and sends
  `X-Robots-Tag: noindex` (`deploy/Caddyfile`). A self-host never advertises the cloud's files (`selfhost/AGENTS.md`).

## Guides

`/guides/<slug>` (compare pages spec, "Guides"): pages that answer a search ("TickTick pricing", "planner apps without a
subscription") with todopia named as one option and as ours. Same generator and rules as the compare pages: the facts and
the text are in `scripts/compare/guides.mjs`, the template in `render-guide.mjs`, `web/guides/<slug>/index.html` is never
edited by hand. TickTick's prices are read from its comparison, so they are written once. The look is `compare.css` under
`.guide` (a column of text ranged left, tables, the live demo in the section about todopia). **Lifetime's price is a live
field** (`{{lifetime}}`; `compare.ts` runs `founding-live.ts` on a page that has one), and words true only while Lifetime is on
sale go in `[[…]]` or an `offer` row. A new guide needs its data only: the sitemap, the build's inputs and the links from the
comparisons follow; Caddy knows `/guides/*`.

## The /ai page

`/ai` (spec `docs/specs/2026-12-13-ai-assistants-design.md` §1.3) is generated with the compare pages: `scripts/compare/ai.mjs`
(`renderAi`) renders `web/ai/index.html` (committed, never edited by hand) from `catalog.ts` + `marks.ts` of
`lib/assistants` (the same steps Settings shows; both import nothing, so Node strips their types) and is in the
sitemap through `renderAll`. Its sheet is `ai.css` (inlines `compare.css`; own `ai-sheet` chunk, so compare pages never load
its rules) and its script `ai.ts` (`stats.ts`, the tiles as a radio group with arrow keys, the Copy buttons with a selected-text
fallback), its own entry chunk (`ai-[hash].js`, no chunk group: a group would drag `stats` into it; `stats` stays in `page-scripts`, so compare pages never load `ai.ts`). **Copy rule:** no "MCP", "OAuth", "token", "endpoint", "server", "JSON" or
"transport" above the collapsed "For developers" `<details>` (`compare.test.ts` checks; a terminal command and the address in
a step are the catalogue's). No loop yet (the owner records it, spec §9): reference no asset that does not exist.

## Goal

A visitor scrolls once and wants Pro (or self-hosts and shares it). The hero's one button (Continue with Google) is in the first screen, over the
live demo, which plays there already (owner 2026-12-20: the hero is low, `.hero-demo`: the mascot, one line of h1, one line under it,
the button with Lifetime Pro beside it, its twin in outline, one width, under each button its terms, "Free for 14 days, no card" and "Pay once, yours forever"; TickTick and Todoist each have an import card with their own marks in `#trust`; the top bar's Start free is an
outline there and solid again below the demo). Until the 3D mascot is ready its own resting pose stands in its place
(`public/landing/mascot-{dark,light}.webp`, a square as high as `.hero-mascot`): a change of its height or look takes new pictures; so does the small one of the top bar, the app's and the demo's (`bar-<theme>.webp`, `landing-media.mjs bar`, then `poster`, whose pictures show it; a new theme needs its own). first action: touch the demo (drag a task, try a theme) within a minute; second: Continue with Google /
Import from TickTick. Below the hero (v2 redesign, `docs/specs/2026-12-17-landing-redesign-design.md`), the page skips the old overdue-list pain block and flows through these chapters:
The hero's demo is one window (owner 2026-12-19, in place of an idle demo and a Features section below): `[data-features]`, nine tabs (Plan, Goals, Shortcuts, Covers, Weather, Tasks, Google Calendar, TickTick import, Todoist import, each with a line icon of the app's own set; Plan first, owner 2026-12-20: it shows what the h1 says, a task from the list onto the calendar; Google Calendar, TickTick and Todoist wear their own marks in the row's one colour (owner 2026-12-20); an import is the real Settings → Import over an empty account, its answers the scene's: the preview counts exactly the tasks that then arrive, and a file of the visitor's own is refused, never pretended read) over the real app, live, never a video or a drawing (owner), the caption under it. One idea a scene, 8 to 12 s, all nine in about 90 s (owner 2026-12-19); a scene makes no sound. Each tab frames `/app/demo#scene=<id>` (`src/app/demo/scenes/`), whose scene plays itself with a drawn pointer and keys; `features.ts` loads the next frame behind the one on the stage while that one ends (`closing`), so it is there the moment the light that fills the tab reaches its end (`SCENES`' times; owner 2026-12-19: no pause between scenes), tells it to `play` and hears `ready`, `done`, `look` (a phone shows a part of the 1200 px app and follows), `zoom` (the camera comes close to what the scene points at, after Screen Studio: one CSS transition of the frame's transform, so it stays sharp at 60 fps; the calendar's edges land on whole device pixels, or the cards under its sticky rows show as a line), `step` (which part of the caption is lit: each caption names the scene's steps in order, a phone shows one at a time) and `key` (a key pressed while a scene holds the focus is the page's). A playing app looks like a video, so until it is the visitor's it says it is none (owner 2026-12-20, in place of the hand-written "Try it live"): a white pill on the window's lower edge (`.demo-try`; the cover's words on a touch screen) and "Click to try" beside their pointer over it (`.demo-hand`, from the scene's `hand`); `.show.taken` hides them. The scenes start once a quarter of the window is seen (a laptop's first screen shows that much) and go on by themselves. A visitor who scrolls to the demo and slows down is carried until the tabs, the window and the caption stand in the middle of the screen (`settle.ts`, owner 2026-12-19): only ever on in the direction of their scroll, giving way to the next wheel, touch or key; not with reduced motion. Every glide the page makes to the demo is that one (`settle.go`: a picked tab, a theme's click, a press), so a scroll of the visitor's own always wins, and a lost frame slows it instead of making it jump. A theme's click gives the app the keyboard, never the wheel: that takes a press in it. Building a theme's mascot can hold a frame, so the hero's (out of sight) and the app's (`data-moving` on the frame, read by `AppMascot`) wait until the page has stood still (`still.ts`). A picked tab plays at once and the show goes on from it, its tab filling as any (owner 2026-12-20), and the page glides until the tabs, the window and the caption are in view (`reveal.ts`) with the bezel lit. Until the first frame is there its picture stands in its place, pixel for pixel (`.demo-poster`, owner 2026-12-20: `demo-{light,dark}{,-phone}.webp`, recorded by `landing-media.mjs poster` without what the visitor's clock says, the dates and the now line); record it again when the demo's tasks or the app's look change. Only a press takes the app (owner 2026-12-19; a sideways wheel used to): it stops the scene and works at once: from then on it is an ordinary demo (`demo-frame.ts`), until a tab is picked, and the caption gives way to "It's yours now" with Start free, the one button on the screen at the demo (its halo swells twice after the third press in the demo, once a visit); a theme's swatch does the same, and later scenes play in that theme. The frame on the stage is named `demo` (the swatches' `target`). A phone sees `demo-*-phone.webp` until the window is nearly seen and the page has loaded, then the app under its cover. Reduced motion: nothing plays. The top bar scrolls away with the hero, so the window is as tall as the screen allows (`--width` of `.demo-stage`), and comes back below the demo as a 56 px strip (`.top-demo.back`, owner 2026-12-19).
1. `#assistant` — the AI block (owner 2026-12-20, in place of `#features`, a list nobody would read; its features are the FAQ's "What else can todopia do?"): a request from life typed in a chat and the real app beside it doing it, in the season's theme (`season.ts` `seasonOf`, as the hero's demo: Christmas in winter; owner 2026-12-20, OLED before), the chat beside it in the app's colours (`.ask.dressed`, read from the app's own tokens once its sheet is there), until the visitor picks a theme under the hero. `assistant.ts` drives the demo's `assistant` scene: `{ask: <id>}` / `{ask: null}` go in, `did` (one change, as its card says it) and `done` come back. The requests and answers are the page's text (`[data-ask]`), the changes are `ASKS` in `src/app/demo/scenes/assistant.ts`; a new request needs both, under one id. "Set a goal" makes a goal (`GOAL`), opens its page at once, and its steps, with their subtasks, come in on it one by one, then glide to their days on the calendar: the tools `manage_goals` and `create_tasks` do the same (owner 2026-12-20). They go on by themselves until one is picked, taken back or the app is pressed, which makes it the visitor's (`demo-frame.ts`; the owner took an untouchable app for a video); a request picked after that loads a fresh app. It starts on an empty week, the lists at their narrowest beside it holding the Inbox alone (owner 2026-12-20: every task is the assistant's, so it shows at once); a list a request needs is made first, as `manage_lists` does. The four requests only create: Empty your head, Set a goal, Plan my week, Before a trip (Sick day went: it moved tasks an empty week has not). It shows only what an assistant can do: no import, no Google Calendar events (MCP R49: it does not see them, so the scene has none). The app loads a screen ahead. On a phone: request, calendar, answer, one screen high. Under it the assistants' logos, bare and large, float in a loose cloud about a live 3D mascot, each bobbing on its own (`orbit.ts`, the places `orbit-place.ts`; owner 2026-12-20 picked it from a ring, two rings and tiles: the block takes the eye): they stand in their places from the start and move while any of it shows (owner 2026-12-20: a burst out of the mascot with its leap read as a slow load), slow under the pointer and still on a logo or the focus; each links to its own steps on /ai (`/ai#assistant-<key>`, which `ai.ts` opens with the tile in view). Without the script they are a row; with reduced motion they stand still; without a GPU the mascot is its picture. The mascot takes the theme picked under the hero.
2. `#themes` — phones only (below 768 px): 6 theme video tiles, each opening `/app/demo#theme=<id>`. From 768 px up the themes are the swatches under the demo, with their own eyebrow and h2 (`.swatches-head`, owner 2026-12-19).
3. `#trust` — "Switching · Bring everything" (owner 2026-12-21): two import cards in a row, TickTick (`#import`) and Todoist. Each shows the app's mark and todopia's, big, with dots in the app's colour running from one to the other (still under reduced motion), one line ("Drop one file. One-click undo."), what comes along as chips with a check, and one Import button. No task counts or timings (a number for engineers, not for someone moving in) and no comparison link on a card (one action per card). Under them one quiet line: Nothing is deleted · No ads, no trackers · Open source (GitHub) · Compare apps → (`/alternatives`). Then the maker's note, hand-written, under his photo (`public/landing/founder.webp`, a 72 px circle; owner 2026-12-21). Self-host is not sold here (owner 2026-12-20: the landing sells the cloud): it lives in the FAQ, the footer (GitHub's `selfhost/`) and the README.
Then `#pricing` (founding ladder + trial/Pro), the 17-item FAQ in a buyer's order (owner 2026-12-23: how it differs, the price, the trial, Lifetime, the refund, the move in, phone and computer, calendars; AI, Goals and self-host last; Raycast comes back once its Store page is live) (`<details>` with `::details-content` animation, synced 1:1 with `FAQPage` JSON-LD alongside `SoftwareApplication` `license`/`codeRepository`/`featureList`), `.end` closing CTA, and a 4-column SEO `footer` (`.site-footer-grid`) linking `/ai`, `/alternatives`, `/vs/*`, GitHub, and legal pages (compare/legal/ai pages keep the single-row `body > footer`).

## Owner's rules (2026-11-24)

- Shortest, plainest text, readable in one second by anyone. English.
- Nothing extra: no badges, glows, icon rows, gradients or other small decorative "AI" elements. The hero demo's
  frame is a bezel lit from above (owner 2026-11-27, after Raycast's); a glow and stars around it were tried and
  dropped.
- Type: h1 64 px, the line under it 18 px; after the hero (owner 2026-11-28, after Raycast's) a section opens with a
  mono `.eyebrow` label in the accent over an h2 of 44 px and a 17 px lead (at most 34em); h3 18 px, body 15 px; the turn
  and the closing line are `.statement`s, 32 px in two tones (`.quiet` for the second line). Smaller on phones.
- Claim only what ships. Google Calendar sync (up to 5 accounts, read-only) is shipped on `main`; Apple Calendar is next. Keep the platform line honest.
- The text and the demo never wait for the mascot's script.

## Who comes, and why

- TickTick / Todoist users: slow, cluttered, the calendar paid or clumsy.
- Time-blockers with tasks in one app and Google Calendar in another, or paying $16–34/mo for Sunsama / Akiflow.
- Keyboard people who like Linear (Hacker News, Product Hunt, Reddit).

Problem: the list grows and never becomes a plan; tasks live apart from time.
Value, in order: know what I do today and when (a week planned in 5 minutes) · calm, nothing forgotten ·
instant, works offline · delight (completion moment, themes).

## Fears → the page's answer

| Fear | Answer |
|---|---|
| Moving thousands of TickTick tasks | TickTick import, shown early; "One click undoes the import"; FAQ |
| A one-person app will die | the maker's note (a person who answers), local-first data; FAQ "What if todopia shuts down?" (the export, the open code) |
| Losing my data if I stop paying | "Nothing is deleted" in the trust facts, the note under the plans, FAQ ("Is there a free plan?", "What happens when the trial ends?") |
| Paying and regretting it | 14 days of everything with no card, then "30-day money back, no questions" in the founding card, FAQ ("Can I get a refund?") |
| No phone app | the browser works on phones; Pro's list shows the apps as coming, included (soon; iOS after Android), FAQ "Does it work on my phone?" |
| My calendar | Google Calendar in the plans' list; FAQ "Does it work with my calendar?" (Google, iCloud, Outlook by link; read-only, offline too) |
| Subscription fatigue | the founding ladder: $49 rising $10 every 25 sales to $149, 500 founders; the hero's pill and a lifetime-first pricing section, FAQ |
| I'll drop it in two weeks | the live demo, no sign-up |
| Why switch from what I use? | FAQ "How is todopia different from TickTick or Todoist?" |
| A plan means scheduling every minute | FAQ "Do I have to plan every minute?" (an hour, a day, or a list) |
| Privacy | "No ads, no third-party trackers", FAQ |
| Why pay for a theme? | the themes shown at work, "Make it a place you love", every theme free to try in the demo; Pro itself is sold as cloud convenience, not themes |

The objections are answered in the trust facts, under the price and in the FAQ (`details`, closed until asked, so the
page stays short). The head's structured data (`application/ld+json`) repeats the FAQ word for word: change both, the
landing e2e compares them. Every answer is a fact that ships; the [agent] promises that bind billing (money back, the launch
price) are listed in the spec's "selling pass" for the owner.

## Pricing (billing spec `docs/specs/2026-12-04-billing-design.md` §5.5, §5.7; pay once, ADR 0088, `docs/specs/2026-12-21-pay-once-pricing-design.md` §8)

- **No free plan, no subscription.** Every account starts with a **14-day trial, everything included, no card**; the
  hero and the closing line promise "Free for 14 days, no card.", the meta descriptions "Try it free for 14 days, no
  card.". Then the person **pays once**: **a year for $29** (`?plan=year-pass`, nothing renews) or **Lifetime Pro** on the
  ladder below. After the trial nothing is deleted: tasks stay readable and exportable, editing pauses until a plan is
  chosen (the trust fact "Nothing is deleted", the FAQ). "Free forever" and "The free plan never loses a feature" are gone.
- **The block (owner 2026-12-21, a design round on localhost):** the eyebrow "Pricing", "Free for 14 days. Then pay
  once.", the lead "Enough time to feel your days get lighter. No card, no subscription."; the season's live mascot under
  it (`pricing-mascot.ts`); then one panel (`.pay`): "Everything included" on the left (`.pay-list`: short lines, ticks),
  the year card (`.pay-card`, "$29", "One-time payment. No subscription.", [Get 1 year]) and Lifetime (`.pay-best`, lifted
  a little and lit, "Best value" an outlined pill on its top edge so the one solid green is its button, the live price,
  "25 left at this price / then $59", [Get Lifetime] in the paywall's green). Both cards' content groups are one height,
  so the two buttons stand on one line; "30-day money back" under each. Under the panel the free start is a line: "Not
  sure yet? Start free for 14 days, no card." The currency and the sales tax are said in the FAQ's free-plan answer.
- **Only what ships gets a tick** (owner 2026-12-09): the Android and iOS apps are the list's last line, `.pay-soon` (an
  open mark, muted, a "soon" pill), included when they ship; the FAQ's phone answer and the year offer's description say
  the same. When an app goes public, it becomes a ticked line, and the FAQ and the description change with it
  (`founding-markup.test.ts` holds the ticked lines to no app). The app's paywall follows the same rule.
- **The mascot (`pricing-mascot.ts`):** the hero's engine, small (compact), silent, built ahead in an idle moment like
  the AI block's; it wears the season's theme (`season.ts`; the theme picked under the hero once picked), loaded before it
  is mounted so it never comes in plain and changes with the engine's turn; until it is ready its picture is the season's
  too (`public/landing/mascot-season-*.webp`, rendered on `icon-stage.html` in compact mode in the frame of
  `mascot-dark.webp`). It watches the pointer and adores while the pointer or the focus is on [Get Lifetime]
  (`setAdoring`, as the paywall). No leap on sight (owner: removed).
- **Lifetime Pro, a price ladder** (`docs/specs/2026-12-01-founding-ladder-design.md`; "Lifetime Pro" since 2026-12-01,
  the code keeps its `founding` identifiers): $49, +$10 every 25 sales, capped at $149, 500 founders, then closed: the
  Lifetime card hides and the year stands beside what is included (`.pay:has(> .pay-best[hidden])`). No timer, no date.
  The hero's pill (`.offer-pill`, "Lifetime Pro $49 · 25 left", owner 2026-12-20) links to `#pricing`.
  - **The markup** carries the launch state (no sales) in `data-founding="price | next | left"` fields; every phrase
    holding `next` sits in `[data-founding-next-only]`; the pill, the Lifetime card, the FAQ's "What is Lifetime?" and the free-plan answer's
    Lifetime half carry `data-founding-offer`; that answer's price is a live field too (its JSON-LD twin says the launch price).
    `founding-markup.test.ts` holds it to `ladderState(0)`, the copy, the CTAs (`?plan=year-pass`, `?plan=lifetime`, no
    `pro-*`), the structured data's offers (the year `Offer` at 29, the lifetime `AggregateOffer` to `LADDER`, no free
    offer), and the FAQ and offer description to `LADDER`'s numbers. `LADDER` itself is checked (`capTierOf`); its seven
    bars (`ladderBars`) are no longer drawn but stay in the shared corpus with the Go port.
  - **Live (`founding-live.ts`):** on load `GET /api/billing/offer` (ruling R1: `{lifetime: {open, price, next, left,
    founders}, pass: {usd}, pro: {monthly, yearly}, currency}`) with a 2 s timeout; `stateOf` takes `open` / `price` /
    `next` / `left` from the server (checkout charges the server's price); an offer that disagrees with
    `ladderState(founders)` is still shown, with a console.warn; `foundingView` → `fillFounding` write the fields; at the
    cap `[data-founding-next-only]` hides; once closed `[data-founding-offer]` hides. A 404 (billing off, a self-hosted
    server) keeps the markup quietly; an error, a timeout or a malformed body keep it with a console.warn; a render error
    is reported (console.error), never an unhandled rejection (`start`). `founding-live.test.ts` covers the fetch and the
    view; `e2e/landing.spec.ts` fills the page from mocked offers (launch on 404, mid-ladder, the cap, closed).
- **The year's price is static:** "$29" on the card, the structured data's year offer and the compare pages'
  (`scripts/compare/pages.mjs` `TODOPIA.price`) are not filled from the offer; they must match the server's
  `billing.YearPassUSD` and the Paddle price, changed together.
- CTA targets: the trial → `/app/signup`, the year → `/app/signup?plan=year-pass`, Lifetime → `/app/signup?plan=lifetime`.

## The hero demo

The real app at `/app/demo` in a frame (`web/src/app/demo/`; seed `seed.ts`), following the visitor's OS color scheme
(`prefers-color-scheme: light` → warm Default Light `oklch(0.957 0.008 85)` with a clean light bezel and no aura/stars;
dark → pure `#000000` page with neutral white ink `oklch(0.96 0 0)` wrapped in `.demo-stage` with a smoked-glass bezel
lit by cool ice-blue shoulders and `#EC35B8` neon-pink center sheen, a faint perimeter glow `.demo-aura`, and four
edge-anchored micro-starfield SVGs `.demo-stars`; taken (`.engaged`), the same two
colours come up quietly across the whole bezel, `.demo::after`, owner 2026-12-19). A week anyone recognises, not an IT team's: lists Work · Home ·
Health · Family & friends; the frame spans the window and the demo opens on as many days as stay readable, from the
week's Monday (`app/demo/view.ts`; a phone's demo page: three days, today on the left); motto "Small steps, every day.";
notes, subtasks and Unsplash covers. Theme swatches are links into the frame's hash (`/app/demo#theme=<id>`), Default
Dark first, the "Try a theme" note beside the theme of the season (`season.ts`, owner 2026-12-19: a year's table by the visitor's date; Christmas in the markup, `swatches.ts` swaps the two; the Shortcuts scene puts the same one on, `&to=<id>`; on a dev server `/?on=2027-04-10` shows another day); `wear.ts` (owner 2026-12-19): a swatch's click also dresses the page, the mark in the bar and the footer, the tab's icon and the mint accents (`--eyebrow` through `:root[data-worn]`, one colour for the dark ground and one for the light); never a scene of the demo, nothing kept for the next visit, and the ground, headings, buttons and the green of a live offer stay; `swatches.ts` marks the one the demo shows (`aria-current`:
Default Light in light mode or Default Dark in dark mode on load, reacting to OS scheme changes until a swatch is
clicked; the name bold in the text colour), and `mascot.ts` mirrors the same OS default on the hero 3D mascot. Each
swatch's dot gives way to its theme's live 3D mascot (`theme-mascots.ts`, owner 2026-12-19: only the nearest look at the
pointer, `attention.ts`; the one under it hops and smiles; always `compact`, as in the app's top bar): all on one WebGL context (`lib/mascot/stage.ts`), built when the row
comes near, asleep while nothing moves. The dots stay below 900 px, on a slow or metered network and without a GPU. A phone's Themes section (`.theme-grid`, owner 2026-12-23: the recordings
there showed an old design) holds all sixteen as pictures of the same mascots, Settings' own (`lib/widgets/theme-stills`, ~42 KB in all, lazy, `?no-inline` so they stay files); the same script
puts the live ones over them when the section comes near, never with Data Saver, on a slow network or under reduced motion; a tile opens `/app/demo#theme=<id>`. Phones
get a screenshot, then the live app itself (see the hero's demo above).

## Recording the pictures and loops

Every picture and loop in `public/landing/` comes from `web/scripts/landing-media.mjs`, never a hand screenshot: it
drives the real demo with Playwright, so the media follow the app when its look or the demo's story changes. Rerun the
job a change touches and look at the result before using it.

```bash
cd web && node scripts/landing-media.mjs features:palette,undo:light --base http://localhost:5262
```

- **Jobs:** `steps`, `themes`, `bar`, `poster`, `moments`, `features`, `tour`, `og` (none = all). `features` and `tour`
  take `<job>:<names>:<schemes>`, both optional (`features::dark` is every feature in dark). Needs a running Vite
  (`--base`, default `:5173`), `ffmpeg` and `cwebp`.
- **`tour`:** the welcome tour's new cards (`features/onboarding/cards.ts`): `tour-{reminders,covers,themes,import,weather}`
  loops, 16:9 at 1280 px, in Default Light / Dark (the tour follows the scheme; the themes loop tries others on). It runs
  in the full Chromium (`channel: "chromium"`: the headless shell denies notifications). The weather loop patches the
  demo seed's settings row (weather on, Lisbon, °C) and answers `/api/weather/forecast` with a made-up forecast
  (`demoWeather`): the demo has no server. `tour-android-{light,dark}.webp` is not from this script: two emulator
  screenshots of the Android app (its 3-day calendar and the home-screen widget) on a plain ground.
- **Run it in the foreground.** Started as a background command, macOS throttles headless Chrome: the capture stalls
  at 0% CPU or dies with "Target page … has been closed". About 30 s per loop; give the tool a long timeout.
- **How a loop is made:** `openDemo` opens `/app/demo#theme=<id>` at a fixed viewport and `forCapture` hides the now
  line and draws the pointer into the page (a screenshot has none; the theme's own pointer where it has one).
  `record` takes back-to-back 2x CDP screenshots of a `cam` rectangle while the steps run, `mark()` stamps cut points,
  `encode` writes a muted H.264 mp4 plus its last frame as the `.webp` still (shown with reduced motion).
  `pointer().glide` moves the mouse with easing, so it reads as a hand; `keycaps` draws the keys a
  loop presses at the frame's foot, in the theme's colours, a beat before the screen changes (`keys.press`).
- **Framing:** a `cam` that holds the whole action (the menu that opens, the popover, the card's new place) and starts
  on a column edge; a feature tile is 4:3 and scaled to 1040 px (two to a row, a tile is at most 524 px on the page).
  `featureDemo(browser, theme, first, from)` puts the day `first` (an offset from today) in the first column and the
  card `from` near the grid's top. Find elements by role and name (`Select tasks on <day>`, `Complete <title>`,
  menu items), never by pixels.
- **The demo's clock:** it marks every task that ended before "now" done, so a loop recorded after lunch shows lunch
  done. A loop that needs open subtasks or an unticked card uses a task days ahead (`Learn to surf`, the day after tomorrow).
- **Themes:** each feature has a light and a dark theme (`FEATURES` in the script; the page picks by
  `prefers-color-scheme`), no two alike side by side. A new feature gets a pair by the same rule.
- **Attachments need a server** (the demo has none): `features:voice` runs on a dev stand — a Go server with the S3
  stand-in, a Vite at `--base` proxying to it, `LANDING_STAND_DATABASE_URL` set. It makes a new account with
  `worker dev-session --email`, signs in by its `tp_session` cookie, picks the theme in ⌘K, stubs the microphone with
  a tone and pastes the demo's own Unsplash photo. A stand: a database of its own (`CREATE DATABASE …`,
  `go run ./cmd/worker migrate`), a bucket (`worker blob-setup` with `TP_BLOB_BUCKET` and `TP_BLOB_CORS_ORIGINS`
  set to the Vite origin), the server with `TP_ENV=dev`; launch configs `landing-features-server` / `-new` in
  `.claude/launch.json` are one.
- **Check before you ship:** a contact sheet shows a whole loop in one image
  (`ffmpeg -i feature-undo-light.mp4 -vf "fps=1,scale=400:-1,tile=4x3" -frames:v 1 sheet.jpg`). Look for a cut-off
  popover, a pointer that never arrives, a keycap over the content. After a re-record, a browser tab may hold a cached
  404 of a file that did not exist yet: reload the file with `fetch(url, { cache: "reload" })`.
- **The page:** a loop is `<div class="loop">` with a `video[data-loop]` (`preload="none"`, a dark `<source>` with
  `media="(prefers-color-scheme: dark)"` first) and a `<picture>` of its stills; `width` / `height` are the encoded
  size.
