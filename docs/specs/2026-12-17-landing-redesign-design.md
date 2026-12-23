# Landing page redesign (v2) — design (2026-12-17)

> Amends `docs/specs/2026-11-24-landing-design.md` (everything below the Hero + Live Demo + Swatches, plus the top navigation bar, structured data, FAQ, and footer). Pricing (`docs/specs/2026-12-01-founding-ladder-design.md` and `docs/specs/2026-12-04-billing-design.md`) is unchanged in this pass and will be revisited separately after the landing ships.

## 1. Intent and why

Before the public launch, todopia needs a landing page that matches the minimal, polished craft of the redesigned app (ADR 0082) and converts two very different zero-budget traffic streams:

1. **Passive technical & search traffic** — Hacker News, Reddit, LinkedIn, articles, Google SEO, and AI search / AEO (ChatGPT Search, Perplexity, Claude, Gemini). These visitors and crawlers look for concrete differentiators: calendar-first timeblocking, local-first speed, Goals, Bring-Your-Own AI via MCP with 30-day undo, AGPL-3.0 open source, and one-command Docker self-hosting.
2. **Short- and long-form content traffic** — YouTube, YouTube Shorts, Instagram Reels, and TikTok. These visitors have a few seconds of attention and want immediate visual proof: real video loops, smooth interactive touches, themes, and the 3D mascot.

The current `web/index.html` has a strong Hero + Live Demo + Swatches, but everything below it feels dated and repetitive: 15 calendar loops/stills across three overlapping sections ("The method", "Your week", "Details"), lifestyle copy that clashes with the dark OLED hero, a full standalone TickTick section that positions todopia as a "TickTick little brother", and zero mention of Goals, AI Assistants (MCP), Raycast, or self-hosting. It also fails to link to `/ai`, `/alternatives`, or `/vs/*`, starving the SEO cluster of internal links.

The owner reviewed a throwaway interactive HTML preview on 2026-12-17 and approved the full structure with one explicit cut: **remove the overdue-list "The problem / To-do lists are where tasks go to die." and "It's not you. It's the list." blocks** so the page flows straight from the Hero + Demo into the crisp 3-step visual strip and the flagship chapters.

## 2. Goals, non-goals, anti-goals

### Goals

- **G1. Match the Hero's craft end to end.** Minimal, dark-first (`#08090c`, light scheme still supported via `[data-theme="light"]`), concise copy, strong visual variety (3-step strip, full-width Goals showcase, split AI playground, 5-card asymmetric bento, Themes + live WebGL 3D mascot stage, split Open Source terminal + trust cards).
- **G2. Surface every 2026 flagship capability.** Prominently showcase **Goals** (visual road, milestones, pace, linked tasks), **AI Assistants** (Claude, ChatGPT, Gemini, Claude Code, Cursor, Codex, Antigravity via MCP + 30-day undo), **Craft** (multi-select drag, `⌘K`/`⌘Z` + Raycast `⌘⇧A`, Google Calendar up to 5 accounts, subtasks/voice/covers, `0 ms` local-first offline), **15 Themes + 3D Mascot**, and **Open Source + Docker self-host (AGPL-3.0)**.
- **G3. Reframe TickTick migration.** Replace the standalone `#import` chapter with a compact horizontal migration bar inside the Open Source & Trust section so todopia owns its own category while keeping a clear path for TickTick users.
- **G4. Maximize SEO & AEO (AI Search Optimization) without visual bloat.**
  - Enrich `SoftwareApplication` JSON-LD with `license`, `codeRepository`, `featureList`, and accurate descriptions.
  - Expand the collapsed `<details>` FAQ (12–14 high-intent questions covering Open Source/self-host, MCP AI assistants, Goals, Raycast, Google Calendar, competitor comparison, offline/local-first, billing/trial, privacy, mobile apps) kept word-for-word in sync with `FAQPage` JSON-LD.
  - Link from the top bar, AI section, and a new 3-column footer to `/ai`, `/alternatives`, `/vs/*`, and `github.com/todopia-app/todopia`.
- **G5. Preserve zero-regression performance and architecture.** Keep the landing script isolated from the app's `ui-*` bundle, keep `page-scripts` under its 1 KB budget, keep all `<video data-loop>` clips lazy-loaded near the viewport with reduced-motion stills, and keep zero horizontal overflow at 375 px.

### Non-goals

- Redesigning the Hero, Live Demo iframe, Theme Swatches, or Hero 3D Mascot (kept as-is, except top-bar navigation links and reconciling hero copy with tests).
- Changing pricing, the Lifetime Pro ladder, or introducing a free cloud plan (separate follow-up pass).
- Building new app features or adding a Structured-style mobile timeline (deferred until after initial revenue).
- Re-recording every existing video loop (reuse existing `public/landing/` loops; no new server-dependent recordings required for v2).

### Anti-goals

- No "AI-slop" decorative clutter: no gratuitous neon gradients, floating badges, icon walls, or verbose marketing paragraphs.
- No fake claims: every claim must match what ships today (read-only Google Calendar up to 5 accounts, Android in closed testing / iOS after Android, exact self-host command from `selfhost/README.md`, honest 14-day trial with no free cloud plan).
- No violation of `founding-markup.test.ts` billing copy rules (never write "free forever" or `$0` in prose that collides with the cloud no-free-plan invariant; reconcile the top-bar button text and hero promise cleanly with tests).
- No second WebGL context racing with the hero mascot on initial load: the Themes section 3D mascot mounts only when scrolled near the viewport and pauses/silences when offscreen.

## 3. Approaches considered

| | Approach | Trade-offs | Verdict |
|---|---|---|---|
| A | **5 flagship visual chapters + 3 lightweight interactive moments** (Goals road, AI prompt-to-calendar + Undo, Themes + live 3D mascot, copyable Docker self-host, plus Craft Bento and AEO FAQ/Footer) | Strong visual variety, converts both content viewers (YouTube/Reels) and technical readers (HN/Reddit/AI Search), reuses existing loops + WebGL mascot engine, modest new landing JS (~2–3 KB gz in landing entry only) | **Chosen by owner** (after reviewing HTML preview, cutting the overdue-list pain block) |
| B | **Ultra-short 4-split showcase** (cut all narrative blocks and interactive previews to 4 image/text splits) | Fastest to scan, least code; misses the interactive "wow" factor for HN/YouTube and gives weaker AEO/trust depth | Rejected |
| C | **Full interactive playground in every chapter** (interactive drag-from-list, interactive calendar bento, live GitHub API stars) | Maximum novelty, but high maintenance cost, risk of "fake UI" feel vs. real recordings, and heavier landing JS | Rejected |

## 4. Page architecture & section decisions

Sections run in this exact order inside `web/index.html`:

### 4.0 Top navigation bar (`<header class="top">`)
- Sticky translucent bar (`backdrop-filter: blur(14px)` over `--background` with subtle bottom hairline).
- Left: brand mark + `todopia` linking to `/`.
- Center nav (hidden below 900 px; mobile keeps brand + actions):
  - `Goals` (`#goals`)
  - `AI` (`/ai`)
  - `Features` (`#craft`)
  - `Compare` (`/alternatives`)
  - `Open source` (`#open-source`)
  - `Pricing` (`#pricing`)
  - `FAQ` (`#faq`)
- Right actions: `Sign in` (`/app/signin`) and primary pill button `Start free` (`/app/signup`) — confirmed by owner (2026-12-17) so `founding-markup.test.ts`'s `$0` guard, `landing.spec.ts`, and `smoke.spec.ts` stay strict.

### 4.1 Hero + Live Demo + Theme Swatches (`section.hero`)
- Kept intact as built: `[data-hero-mascot]`, `.offer-pill` (`data-founding-offer`), H1 (`Your to-do list, finally on your calendar`), lead, `Continue with Google` CTA, promise line, `.demo-stage` with `iframe[name="demo"]`, `.phone-demo`, and `.swatches`.
- *Reconciliation note:* The uncommitted hero copy changes (`Your to-do list, finally on your calendar` and `14 days free, no card · Open source`) require updating `landing.spec.ts` line 33 (H1 expectation) and `founding-markup.test.ts` line 77 (promise count / wording) in the same commit. The TickTick link in the hero promise continues to point to `#import` (the compact migration bar inside `#open-source`).

> Amended 2026-12-19 (owner): 4.2–4.5 are superseded. How it works was dropped; Goals, AI and Craft became one section,
> `#features`: seven tabs over one stage, the live app playing a scene (`src/landing/features.ts`,
> `src/app/demo/scenes/`; no video, no drawing), the other features as a list under it, and
> one line for AI linking to `/ai`. The tabs advance by themselves and never take over the scroll. The same day the tabs and
> their scenes moved into the hero's demo, one window in place of two: `#features` keeps only the list and the AI line, and
> a phone gets the live app too, in place of its screenshot and "Try the demo".
>
> Amended 2026-12-20 (owner): `#features` is gone. In its place `#assistant`: a chat and the real app side by side, four
> requests from life ("Too much in my head…", "I want to open my own online shop… make it a goal", "I'm sick. Clear my tomorrow.", "We fly to Lisbon…") done on the calendar, "Undo
> that", and the app the visitor's on a press. The small features became an FAQ answer.

### 4.2 Section 1 — How it works (`section#method`)
- Replaces the old `.pain` block (cut by owner) and merges the old "The method" + "Your week" into one tight 3-card horizontal strip.
- Eyebrow: `How it works` · H2: `Plan the week in five minutes` · Lead: `A list says what. A plan says when.`
- 3 cards (`ol.steps`), each using the existing `video[data-loop]` + `<picture>` pattern (`preload="none"`, light/dark `<source>`, `.webp` fallback for reduced motion):
  1. `01 · CAPTURE` — `Dump everything into lists` (`step-lists-{dark,light}`)
  2. `02 · TIMEBLOCK` — `Drag onto your week` (`step-drag-{dark,light}`)
  3. `03 · FINISH` — `End the day done` (`step-done-{dark,light}`)

### 4.3 Section 2 — Goals (`section#goals`)
- Eyebrow: `Goals` · H2: `See the whole road.` · Lead: `Track a real target with milestones, calm pace forecasts, and daily calendar tasks linked straight to the goal.`
- **Interactive Goal Road showcase** (pure semantic HTML + inline SVG + small module in `src/landing/showcase.ts`, zero external deps, works cleanly without JS at its initial state of `31,500 / 50,000`):
  - Header: green goal dot, `50,000 YouTube subscribers · 31,500 / 50,000`, dynamic pace pill (`On pace · Est. Sep 14` / `Target reached` / `Need +420 / day`), and `+2,500 check-in L` button.
  - Curved SVG road with dashed full track, lit progress stroke, 4 milestone stops (`10k`, `25k`, `40k`, `50k`), and a moving "you are here" pin.
  - Interactive range slider (`0..50000`, step `500`) + button to log progress; updates the road, milestones, readout, and pace label live.
  - Bottom row of 3 linked calendar task chips (1 completed, 2 scheduled with day & time) illustrating how calendar blocks connect to the goal.
- Below the showcase: 3 concise feature columns (`Two keystrokes to log` with `L`, `Linked to your calendar`, `Calm pace, zero guilt`).

### 4.4 Section 3 — AI Assistants (`section#ai`)
- Eyebrow: `AI assistants · MCP` · H2: `Plan by talking to your own AI.` · Lead: `Connect Claude, ChatGPT, Gemini, or your coding agent in one minute. Every change is logged and undoable for 30 days.`
- Brand pill row using the existing crisp SVG marks (from `web/ai/index.html` / `lib/assistants/marks.ts`): Claude, ChatGPT, Gemini, Claude Code, Cursor, Codex, Antigravity.
- **Interactive Prompt → Calendar Diff Playground** (works statically on initial `plan` scenario without JS; enhanced by `src/landing/showcase.ts`). Every scenario strictly matches shipped MCP capabilities (per `docs/specs/2026-12-13-ai-assistants-design.md` R49 and `/privacy` Google OAuth Limited Use compliance, AI assistants never read connected Google Calendar events and have no direct `goal_id` parameter; assistant undo has no redo):
  - Left: 3 selectable prompt buttons (`aria-pressed`):
    1. Claude: plan tomorrow from Inbox tasks around existing todopia blocks — deep work in the morning, admin after lunch, workout at 6 PM.
    2. ChatGPT: move unfinished afternoon tasks to Friday after 2 PM.
    3. Cursor / Claude Code: break "Ship v1 launch" into three 45-minute tasks in the Launch list.
  - Right: sleek mini-calendar card (`todopia.app/mcp · live sync`) showing scheduled/moved tasks with smooth state transitions + an interactive **`Undo`** bar demonstrating 30-day reversibility (after undoing, the preview button switches to **`Replay`** — never "Redo" — to replay the demo animation).
- Footer row under the playground: plain factual line naming Model Context Protocol (MCP) + link `See 1-minute setup for 8 assistants →` to `/ai`.

### 4.5 Section 4 — Craft Bento (`section#craft`)
- Replaces the repetitive 8-tile `#features` grid with a 12-column asymmetric 5-card bento (`7 + 5` on row 1, `4 + 4 + 4` on row 2; stacks to 1 column on mobile):
  1. **(7 cols) Multi-select & Calendar Gestures:** reuses existing `feature-move-{dark,light}` loop (`Plans changed? Move the whole afternoon.` + `⌥`-drag copy).
  2. **(5 cols) Keyboard-first + Raycast:** reuses existing `feature-palette-{dark,light}` loop (`⌘K`, `⌘Z`) + inline Raycast Quick Add pill (`⌘⇧A from any app on Mac`).
  3. **(4 cols) Google Calendar beside tasks:** clean HTML/CSS multi-account lane graphic (`Work` + `Personal` meetings next to a todopia task; `Connect up to 5 Google accounts. Cached offline too.`).
  4. **(4 cols) Subtasks, voice notes & covers:** reuses existing `feature-subtasks-{dark,light}` loop (`Nest up to 10 levels, record voice memos, or paste screenshots straight into a task.`).
  5. **(4 cols) Instant & local-first:** typographic `0 ms` metric card (`LOCAL-FIRST ENGINE` · `UI never waits on the network. Works offline and syncs cleanly over WebSockets.`).

### 4.6 Section 5 — Themes & 3D Mascot (`section#themes`)

> Amended 2026-12-19 (owner): from 768 px up the themes are the row under the demo, with its own eyebrow and h2, in three
> rows (5 · 6 · 5), each theme a live 3D mascot (the nearest look at the pointer). All share one WebGL context, in the
> minimal (`compact`) look of the app's top bar, and sleep when nothing moves. The section below is for phones only, its tiles without the mascot stage.

- Eyebrow: `Themes & 3D Mascot` · H2: `A planner you actually want to open.` · Lead: `15 handcrafted themes — each with its own font, soundscape, completion moment, and interactive 3D mascot.`
- **2-column showcase (`mascot-showcase`):**
  - Left (desktop `>= 768px` only; hidden and never mounted on phones `< 768px` so mobile avoids a second WebGL context and keeps fast scroll): Live WebGL 3D mascot stage (`[data-themes-mascot]`) powered by the existing lazy `mountMascot3D` (`src/lib/mascot/index.ts`).
    - Starts as a static fallback image (`logo.webp`) and mounts WebGL **only** when scrolled within `200px` of the viewport (`IntersectionObserver`), starting on `blossom` (Sakura).
    - Relies on `mountMascot3D`'s built-in visibility pause & `onVisibilityChange` audio silence when offscreen so it never competes with the Hero mascot or wastes GPU/audio.
    - Displays active theme name, short mood label, and a direct link `Open in live demo →` (`/app/demo#theme=<active>`).
  - Right: 6 existing theme video tiles (`Sakura / blossom`, `Paper / paper`, `Midnight / midnight`, `Forest / forest`, `Halloween / halloween`, `Christmas / christmas`) using `video[data-loop]` + `.webp` poster.
    - On desktop (`>= 768px`), clicking a tile switches `[data-themes-mascot]` to that theme immediately (with its 3D model, lighting, and soundscape) AND updates the showcase tint + `Open in live demo →` link; clicking `Open in live demo →` activates that theme in the framed hero demo (via the matching swatch).
    - On phones (`< 768px`), `[data-themes-mascot]` is omitted and tapping any tile navigates straight to `/app/demo#theme=<id>`, preserving `landing.spec.ts`'s mobile theme-tile test intact.

### 4.7 Section 6 — Open Source, Self-Host & Trust (`section#open-source`)
- Eyebrow: `Open source & trust` · H2: `Open source. Yours to keep.` · Lead: `Run the hosted cloud in one click, or self-host the entire stack on your own server. Even if todopia disappears, your planner stays yours.`
- **2-column split:**
  - Left: Dark terminal card (`selfhost · Docker Compose · AGPL-3.0`) with the exact 4-line quick start from `selfhost/README.md`:
    ```bash
    git clone https://github.com/todopia-app/todopia.git
    cd todopia/selfhost
    docker compose pull && docker compose up -d
    ```
    Includes a working `Copy` button (with clipboard fallback), `~300 MB RAM · Go + Postgres + Caddy · All features included`, and `GitHub →` (`https://github.com/todopia-app/todopia`).
  - Right: 2×2 crisp trust cards:
    - `Self-host for free` (every theme, attachments, reminders, Goals, AI/MCP, and TickTick import on your own machine — avoids the phrase "free forever" so billing copy guards stay strict)
    - `Nothing is deleted` (stop paying and your tasks stay readable and exportable)
    - `No ads, no third-party trackers` (self-counted visits without cookies; encrypted in transit)
    - `Built to last` (Protobuf, PostgreSQL, Svelte 5, Go — clean auditable code)
- **Compact TickTick migration strip (`#import`):** Single horizontal bar below the split: `Coming from TickTick? Bring lists, tags, subtasks, dates, reminders and repeats — 4,577 tasks in 1.5s, with one-click undo.` + `[Import from TickTick →]` (`/app/signup`).
- **Maker note:** Compact authentic quote from Dima with `logo.webp` avatar and `mailto:hello@todopia.app`.

### 4.8 Section 7 — Pricing (`section#pricing`)
- **Kept untouched in this pass** (exact `data-founding*` markup, ladder chart, seat bar, refund guarantee, trial + Pro row, and `founding-live.ts` wiring).

### 4.9 Section 8 — FAQ & Structured Data (SEO / AEO Engine)
- `<section id="faq" aria-labelledby="faq-heading">` with `.faq` containing 13–14 collapsed `<details><summary>...</summary><p>...</p></details>` items.
  - Styling uses Modern Web Guidance accordion pattern: rotated chevron `::before` marker next to label text, smooth `::details-content` height animation (`interpolate-size: allow-keywords`, `transition-behavior: allow-discrete`, `contain: layout`) gated by `@media (prefers-reduced-motion: no-preference)`, non-exclusive so users can compare answers.
  - Keep `<p>` directly inside `<details>` so `landing.spec.ts` ("the FAQ's structured data says what the FAQ says") and `founding-markup.test.ts` continue to work verbatim.
- **New AEO questions added** alongside existing billing/privacy/offline/TickTick/GCal/phone questions:
  1. `Is todopia open source and can I self-host it?` (AGPL-3.0, GitHub, Docker Compose, ~300 MB RAM, all features free on your own server)
  2. `Can I connect Claude, ChatGPT, Gemini, or Cursor to todopia?` (MCP at `todopia.app/mcp`, 1-minute setup, 30-day undo log)
  3. `How do Goals work in todopia?` (visual road, milestones, `L` quick check-in, pace/forecast, linked calendar tasks)
  4. `Does todopia have a Raycast extension?` (open-source extension, `⌘⇧A` Quick Add from any Mac app)
  5. Updated `How is todopia different from TickTick, Todoist, Sunsama, or Akiflow?` (calendar-first, local-first, open source, Goals, MCP, $48/yr vs $192–$228/yr)
- **Structured data (`application/ld+json`):**
  - `SoftwareApplication` adds `license: "https://www.gnu.org/licenses/agpl-3.0.en.html"`, `codeRepository: "https://github.com/todopia-app/todopia"`, and `featureList` array of concrete capabilities.
  - `FAQPage.mainEntity` matches every visible `.faq details` question & `<p>` answer word for word.

### 4.10 Section 9 — Closing CTA & 3-Column SEO Footer
- Closing CTA (`section.end`): `Stop moving the same tasks to tomorrow.` / `Five minutes tonight, and tomorrow starts with a plan.` + `Continue with Google` + `Free for 14 days, no card. Or sign up with email`.
- **Footer (`<footer>`):** 4-column desktop grid (brand blurb + 3 link columns, stacks cleanly on mobile):
  - **Product:** Goals (`#goals`), AI Assistants (`/ai`), Features (`#craft`), Pricing (`#pricing`), Live Demo (`/app/demo`)
  - **Compare:** All alternatives (`/alternatives`), vs TickTick (`/vs/ticktick`), vs Todoist (`/vs/todoist`), vs Sunsama (`/vs/sunsama`), vs Akiflow (`/vs/akiflow`), vs Motion (`/vs/motion`), vs Morgen (`/vs/morgen`)
  - **Open Source & Legal:** GitHub (`https://github.com/todopia-app/todopia`), Self-host (`#open-source`), Privacy (`/privacy`), Terms (`/terms`), Refunds (`/refund`), Contact (`mailto:hello@todopia.app`)

## 5. Technical constraints & bundle architecture

- **Single bundled landing script, zero `ui-*` coupling:** Add one small entry module `web/src/landing/showcase.ts` (Goals slider/button, AI prompt switcher + Undo, Docker command Copy button, and Theme-section lazy WebGL mascot wiring via dynamic `import("../lib/mascot/index")`). Reference it from `web/index.html` alongside existing landing modules; Vite bundles them into the landing's single module entry script (`landing-[hash].js`), keeping `script:not([type="application/ld+json"])` count = 1, zero `/assets/ui-*` preload, and zero bytes added to `page-scripts` (which stays under its 1 KB budget for compare pages).
- **CSS & Motion:** Add the new section styles in `web/src/landing/landing.css` (cleaning up orphaned `.pain`, `.endless`, `.scrawl`, `.life`, `.moments`, `.wide-shot`, old `.features` rules so `landing.css` shrinks rather than bloats). Use scroll-driven entry reveals (`@supports ((animation-timeline: view()) and (animation-range: entry))` + `@media (prefers-reduced-motion: no-preference)`) animating only `opacity` and `transform`, as progressive enhancement. Support both dark default and `:root[data-theme="light"]`.
- **Loops & Reduced Motion:** Every video clip (`step-*`, `feature-move`, `feature-palette`, `feature-subtasks`, `theme-*`) keeps `<div class="loop"><video muted loop playsinline preload="none" data-loop>...</video><picture>...</picture></div>` so `loops.ts` loads/plays only near the screen and reduced motion shows stills.
- **Tests updated in the same commit:**
  - `web/src/landing/founding-markup.test.ts` (reconcile hero promise wording / button text if needed; verify zero violations of no-free-plan rules)
  - `web/src/landing/showcase.test.ts` (new unit tests for Goals road progress/pace calculation, AI scenario state & undo/redo logic)
  - `web/e2e/landing.spec.ts` (update H1 assertion, theme-tile assertion, add checks for Goals check-in, AI prompt + Undo, Docker Copy button, expanded FAQ JSON-LD sync, and 375 px zero horizontal overflow)
  - `web/src/landing/AGENTS.md` (updated to document the new sections, `showcase.ts`, and AEO/footer structure).
- **Orphaned assets check:** Keep `life-week-*`, `feature-*`, `moment-*` files in `web/public/landing/` ONLY where still referenced by `/vs/*` compare pages or `/alternatives` (`grep` `web/scripts/compare/` before removing any media file!). The `step-*`, `feature-*` and `tour-*` clips are deleted since 2026-12-23 (ADR 0095).

## 6. Left to the builder

- Exact pixel spacing, responsive breakpoints, and light-theme color adjustments for the new cards and SVG road.
- Exact micro-copy polish within the factual constraints above.
- Whether `themes-mascot` shares helper logic inside `mascot.ts` or lives in `showcase.ts` (as long as the hero mascot's existing behavior and tests remain untouched and only one dynamic import path to `lib/mascot/index` is emitted).
- Verifying which `public/landing/` media files are still referenced by `web/scripts/compare/` before removing any unreferenced stills/loops.
