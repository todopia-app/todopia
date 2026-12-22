# Task cover — Design

Status: design study and spec, 2026-11-17/18. Written overnight by an agent under the owner's standing authorization
("decide yourself, do not ask"); every open question is decided and marked **[agent]** in §3.2 with the reason and
the cost if wrong, for the owner's review. **Approved for implementation by the owner (2026-11-18); step 1
(Unsplash covers) built on 2026-11-18 (implementation amendments §3.3; as-built rulings C1–C12 in the
[plan](../plans/2026-11-18-task-cover.md#as-built-deviations); [ADR 0020](../adr/0020-task-covers.md)); step 2
(uploads) waits for M5d.** Foundation: §2.3, §5, §6, §7.2, §10.3, §11,
§12.1. Builds on M3a (cards, bars), M2c (the task editor), M4c (selection) and M5d (attachments, for uploads).

Evidence: the throwaway prototype [`docs/design/task-cover/prototype/index.html`](../design/task-cover/prototype/index.html)
(real card, bar and row styles, Loam tokens, real Unsplash photos), its screenshots
[`treatments-light.jpg`](../design/task-cover/treatments-light.jpg), [`treatments-dark.jpg`](../design/task-cover/treatments-dark.jpg),
the chosen treatment at 2× [`chosen-light.jpg`](../design/task-cover/chosen-light.jpg),
[`chosen-dark.jpg`](../design/task-cover/chosen-dark.jpg), the measured title contrast
[`contrast.json`](../design/task-cover/contrast.json) and the zoom experiment
[`perf.html`](../design/task-cover/prototype/perf.html) → [`perf.json`](../design/task-cover/perf.json).
Re-render with `cd web && node ../docs/design/task-cover/prototype/shoot.mjs` (`PERF=1` adds the zoom experiment).

Legend: **[owner]** = the owner's words; **[agent]** = decided by the agent (§3.2); **[finding]** = a fact checked in
the code on `polish/owner-feedback-1` (`90c2e92`) or in Unsplash's documentation (cited).

## 1. Intent

The owner, with a TickTick screenshot (a task "Семья" shows a family-at-sunset photo as the background of its calendar
cards and of its sidebar row) **[owner]**:

> Feature — an Unsplash photo or a user's own photo as the task's background instead of the bg colour. The photo is
> shown both in the calendar and in the sidebar. Think about how it should look, test it, and choose the best.

In scope:

- A **cover** on a task: an Unsplash photo (search in a picker) or the user's own photo (upload).
- Shown on the task's **calendar cards** (timed), **header bars** (all-day / crossing midnight), its **sidebar row**
  and the **task editor**; in light and dark; with selection, done, upcoming-occurrence and overlap states.
- Commands "Set cover…" and "Remove cover", reposition (focal point), undo, sync, offline.
- The server's Unsplash proxy (the key never ships to the client), download tracking, attribution.

Out of scope (later, §14): list covers, covers in search results and the palette, generated / gradient covers, GIFs,
a cover on the trash entries.

## 2. Findings [finding]

- **F1 Cards and bars paint one flat surface.** `Card.svelte` and `HeaderLanes.svelte` set `--surface` (the list
  hue's `--pop-*-surface`) and `--edge` (its ink) inline; the card is `overflow: hidden`, `container-type: size`,
  radius 6 px, a 3 px left border in `--edge`, a 12 px / 600 title, an 11 px time in `--edge`; the one-line form below
  34 px height, no checkbox at ≤ 15 px. At the default 1 px/min a 30-minute card is 30 px (one line) and a 15-minute
  card 15 px (no checkbox). Bars are 20 px (24 px lanes). The card's place uses registered, non-inherited custom
  properties, so a zoom restyles one element (the ribbon body) and the cards only re-lay out (M3a, `Ribbon.svelte`).
- **F2 Sidebar rows have no colour today.** `TaskRow.svelte` is a 32 px (44 px coarse) pill on the sidebar's
  background with `--accent` on hover; the list's colour lives on the list row. The selected row's slot is tinted
  `--sidebar-accent` (M4c). The trailing actions (`⋯` on coarse pointers, trash) are `opacity: 0` until hover, but
  take their space (2 × 28 px + gap).
- **F3 The checkbox is themeable from outside.** `ui/Checkbox.svelte` reads `--input`, `--tone`, `--primary` and
  `--primary-foreground`; custom properties inherit, so a cover can restyle it from the card without touching the
  component.
- **F4 The task's mask paths are per column** (`sync/entity/task.go`, `taskMask`), the mutation patch is a whole
  `Task` with a `FieldMask` (`sync.proto`); a message-typed field under one mask path is replaced as a whole (LWW
  per field, foundation §6.4).
- **F5 The CSP blocks foreign images.** `deploy/Caddyfile`: `default-src 'self'` with no `img-src`, so a hotlinked
  `images.unsplash.com` URL is refused in production today. (Vite dev sets no CSP.)
- **F6 No blob storage, no attachments yet.** No `platform/blob`, no `attachment` table, no proto fields; M5d builds
  them (local MinIO, presigned PUT; foundation §10.3: the client uploads the object *and a thumbnail it made*;
  downloads are a 302 to a short-lived presigned GET).
- **F7 Budget state.** Shell 148.07 of 150 KB gz after M5b (HANDOFF §5; 149.98 KB on `main` on 2026-11-18, see B5); the task editor is a lazy chunk (limit
  12 KB) and its date panel's repeat section another; the calendar drop budget sits at its edge (≈ 16 ms p95 with
  the 50-series seed).
- **F8 Unsplash's rules** (checked 2026-11-18):
  - Hotlink: "All API uses must use the hotlinked image URLs returned by the API under the `photo.urls` properties",
    for every use, not only search results; re-hosting needs Unsplash's API team
    ([guideline: hotlinking](https://help.unsplash.com/en/articles/2511271-guideline-hotlinking-images)). Sizes are
    made by appending `w`, `h`, `crop`, `fit`, `fm`, `auto=format`, `q`, `dpr` to `urls.raw`, keeping its `ixid`
    ([API documentation, "Dynamically resizable images"](https://unsplash.com/documentation#dynamically-resizable-images)).
    Focal-point crop parameters (`fp-x`, `fp-y`) are **not** documented.
  - Download tracking: when a user "does something with the photo, usually inserting or setting it somewhere" —
    Unsplash's own example is Trello setting a board background — the app sends a request to
    `photo.links.download_location`, authorized with the `client_id`, asynchronously, keeping its query parameters
    ([guideline: triggering a download](https://help.unsplash.com/en/articles/2511258-guideline-triggering-a-download)).
  - Attribution: wherever a photo is displayed, credit the photographer and Unsplash, linking to the photographer's
    profile, every link with `?utm_source=<app name>&utm_medium=referral`; recommended form "Photo by *Name* on
    *Unsplash*" ([guideline: attribution](https://help.unsplash.com/en/articles/2511315-guideline-attribution);
    [API Terms §9](https://unsplash.com/api-terms)). The guideline says nothing about small displays.
  - Keys: keep the Access Key and Secret Key private; call through a proxy rather than from the client; never make
    users register their own Unsplash developer account
    ([API guidelines](https://help.unsplash.com/en/articles/2511245-unsplash-api-guidelines); [API Terms §2](https://unsplash.com/api-terms)).
    Requests carry `Authorization: Client-ID <access key>`.
  - Rate limits: **demo 50 requests per hour; after approval for production 1 000 per hour** (the documentation's
    current figure — the brief's "5 000 / h" is out of date); only `api.unsplash.com` counts, image requests to
    `images.unsplash.com` do not; responses carry `X-Ratelimit-Limit` / `X-Ratelimit-Remaining`
    ([API documentation, "Rate limiting"](https://unsplash.com/documentation#rate-limiting)). A production
    application must show, with screenshots, that every guideline is met.
  - Usage: don't use "Unsplash" in the app's name, don't replicate Unsplash (wallpaper apps, unofficial clients),
    non-automated, high-quality uses only ([API guidelines](https://help.unsplash.com/en/articles/2511245-unsplash-api-guidelines)).
  - `GET /search/photos`: `query`, `page`, `per_page` (≤ 30), `orientation`, `content_filter` (`low` | `high`), `color`,
    `order_by`; a photo carries `id`, `width`, `height`, `color`, `blur_hash`, `alt_description`, `urls.{raw, full,
    regular, small, thumb}`, `links.download_location`, `user.{name, username, links.html}`.
  - `images.unsplash.com` answers with `cache-control: public, max-age=31536000`, `access-control-allow-origin: *`
    and `cross-origin-resource-policy: cross-origin` (checked with `curl -I`): a browser keeps a rendition for a year
    and serves it offline from its HTTP cache.

## 3. Approaches and decisions

### 3.1 Treatments compared (tested in the prototype)

Every treatment was built at real sizes on the real styles (F1, F2) and photographed in light and dark with six
photos: family at sunset, night sky, bright clouds, a busy flower field, a portrait, and a near-white photo (the
worst case for white text). The prototype measures each title's contrast in the page: it paints the treatment
into a canvas exactly as the CSS layers it (photo with `cover` and focal point, scrim, theme dim, mask), reads the
pixels under the title's glyph run and reports **p5** (95 % of the pixels reach at least this) and **min** (the
worst pixel), against WCAG AA 4.5:1 (12 px text). 20 specimens per treatment per theme:

| Treatment | Look | Worst p5 light / dark | Specimens under 4.5:1 (light / dark) | Verdict |
|---|---|---|---|---|
| **(a)** Full-bleed photo + gradient scrim, white text | Rich, TickTick-like. Text sits at the card's **top** (the top edge is the start time), so the scrim must run **top-down**; a literal bottom-up scrim shades nothing under the title | 3.64 / 3.64 | 9 / 9 (bright photos, every bright row) | Right idea, scrim too light at the text |
| **(b)** Photo + uniform 45 % dim, white text | Flat, muddy on tall cards; still fails the near-white photo | 3.95 / 3.95 | 8 / 8 | No |
| **(c)** Photo in the right part fading into the list colour, normal text | Calm and keeps list identity, but a title on a narrow or overlapped card runs over the photo (1.1:1 measured) and a tall card shows a ghosted half-photo | 1.07 / 1.42 | 3 / 4 (all cards) | No for cards; **yes for sidebar rows** |
| **(d)** Blurred photo under 55 % list colour, normal text | Pleasant colour wash, but the photo is unrecognisable (the family becomes an orange smear), so it fails the brief; and the blur is expensive (below) | 3.46 / 2.88 | 3 / 9 | No |
| **(e) chosen** | Calendar: (a) refined — a scrim in **px stops** (heavy under the title, light below), a theme dim, a white inner ring for selection. Sidebar: (c) refined — a fixed 112 px photo at the row's right end, the title stopping short of it | **5.10 / 6.52** | **0 / 0** | **Chosen** |

Performance (`perf.html`: 504 cards in a week, 20 distinct photos, a 90-frame zoom 1 → 2.5 px/min, the scale a
registered non-inherited property as in the ribbon; three runs, headless Chromium, frames capped at 60 Hz, so the
main-thread time is the sensitive figure):

| Mode | Frames > 20 ms (of 90) | Main-thread time during the zoom |
|---|---|---|
| No covers (today) | 0 / 0 / 0 | 366–396 ms |
| One card in eight covered, treatment (e) | 0 / 0 / 0 | 363–377 ms (no measurable cost) |
| Every card covered, (e) | 0 / 1 / 0 (3–7 in an earlier run on a loaded machine) | 515–577 ms (≈ +2 ms a frame) |
| Every card covered, photo sized to width (the lever, §11.2) | 0 / 0 / 0 | 427–591 ms |
| Every card covered, (d) blurred | 9 / 5 / 4 | 800–835 ms |

### 3.2 Agent decisions [agent]

| # | Decision | Why | Cost if wrong |
|---|---|---|---|
| A1 | **Calendar cards: treatment (e)** — full-bleed photo, scrim `rgb(0 0 0 / .60)` at 0 → `.56` at 20 px → `.36` at 38 px → `.10` at 96 px → `0` at 100 % (amended 2026-11-18 after the pure-white measurement: the first stops `.56 / .50 / .34` gave 4.1–4.3:1 on a photo of pure #fff), white text with a soft shadow, the list's 3 px edge kept | Passes 4.5:1 on every measured photo in both themes, and on a photo of pure #fff (4.94 at the worst title row, 5.57 at y 4; the browser test binds it); px stops make a short card evenly shaded and let a tall card show its photo below the text; the edge keeps list identity | The time label (`.86` white, 11 px) is secondary text and stays under 4.5:1 on pure white; the text shadow helps but is not counted; the stops are one CSS rule to retune |
| A2 | **Header bars: full-bleed photo under a uniform `.56` scrim**, white text | A bar is 20 px: one text line, so a gradient would be uniform anyway; 4.94:1 on pure #fff (amended 2026-11-18: the first `.52` gave 4.27:1; the minimum that passes is `.54`) | None beyond tuning |
| A3 | *(gone 2026-12-22, owner: rows show no cover, list covers spec §4.6; A4 with it)* **Sidebar rows: treatment (c) refined** — the photo in a fixed **112 px** box at the row's right end (3 px inset top and bottom, the pill's right radius), masked from transparent to opaque at 85 %; title and checkbox stay on the sidebar in the normal colours; the title ends 12 px before the photo (it already stops before the 76 px of actions) | The sidebar "must stay clean" **[owner, M5 brainstorm §2]**; a full-bleed photo per row makes a list of covered tasks a column of stripes (prototype (a), (b)); text on the sidebar needs no contrast guard (measured ≥ 6.5:1) and keeps the completion moment's muted strike; a fixed width leaves a resized sidebar's extra room to the title | A long title truncates ≈ 88 px earlier on a covered row; the owner may want TickTick's full-row photo (one CSS block; (a)'s row look is in the screenshots) |
| A4 | Row states: on hover / focus the photo fades to 30 % (the actions then read on the accent); a done row's photo 45 %; the selected row's photo 90 % on its tint; on a coarse pointer (actions always shown) the photo is 30 % | The actions sit on top of the photo's left edge; done stays quiet like its title | None |
| A5 | **A theme dim `--cover-dim`**: 0 in light, `.15` black in dark, layered over every cover (cards, bars, rows, the editor) | A photo is far brighter than Loam's dark surfaces; unattenuated it glares in dark mode (prototype dark screenshots); it also raises dark contrast (6.5:1 worst) | A dark-mode user may find covers slightly dull; one token |
| A6 | **Selected card or bar**: the existing `--ring` outline plus a white inner ring (`box-shadow: inset 0 0 0 3.5px`); since the merge with `main` the ring is the card's own 1.5 px line, shown only while the keyboard drives (`data-input`), and the white ring follows it | The green ring alone vanishes on foliage and sunsets (prototype); white separates it on any photo | None |
| A7 | **Done and upcoming occurrences unchanged**: the card's `opacity .55` (done) / `.7` (virtual) and the strike apply to the whole card; no grayscale filter | A `filter` per card is extra compositing during zooms; opacity already reads "done" with the check | None |
| A8 | **The checkbox on a cover** is restyled from the card through inherited custom properties (F3): `--input: rgb(255 255 255 / .16)`, `--tone: rgb(255 255 255 / .92)`, `--primary: #fff`, `--primary-foreground: <Loam primary>` — no change to `ui/Checkbox` | Legible on every photo in the screenshots, both themes; zero component cost | None |
| A9 | **A focal point** `(x, y)` in percent (default 50 / 50), applied as `background-position` on every surface; "Reposition" in the editor drags it | Cards are wide and short, bars thin, rows a small box: the centre crop cuts faces (the portrait specimen uses y = 28 %); `object-fit`-style crops need one value for all shapes; Unsplash documents no focal-crop parameter (F8), so cropping stays in CSS and one rendition serves every shape | The point is approximate on extreme shapes (a 20 px bar shows a band through it) |
| A10 | **One "card" rendition per cover, 480 px wide** (`&w=480&q=60&auto=format` on `urls.raw`), used by cards, bars and rows; a **1080 px** rendition for the editor's strip only; picker tiles 200 px | One URL per cover means one download and one decode however many cards show it (a series has many); 480 px covers a 150–240 px card on a 2× screen; small (measured 5–36 KB for the six prototype photos at `w=400`) | Very wide cards (Day view, ~800 px) look soft; a `dpr`/width bucket is an additive change of the URL builder |
| A11 | **The cover paints its stored colour first** (`background-color`, under the photo layer), then the photo when it arrives; **no blurhash** stored or decoded | Zero JS and zero shell cost; with the scrim on top the colour already reads as "a photo is here"; the year-long HTTP cache (F8) makes later paints instant, also offline | First paints on a new device show a flat colour for a moment; `blur_hash` is an additive proto field if the owner wants it |
| A12 | **The cover is one field of the task** — a `TaskCover` message under one mask path `cover` (proto), one `cover jsonb` column (server); absent = no cover | A cover changes as a unit (photo, credit, colour and focal point belong together): field-level LWW (F4) on one path cannot mix two covers; `reminders` is already planned as `jsonb` (foundation §5.1) | A concurrent reposition and change: the later wins whole (correct) |
| A13 | **Covers are per task only, not per list**; any task may have one (subtasks too) | The owner asked for the task's background; a list cover would paint every card of a list alike and compete with the list colour, the list's identity | A per-list default is a later additive field (`list.cover`, falling back on the task's) |
| A14 | **A series' cover shows on all its occurrences**; a completed or detached copy **copies** the cover (it is a task field like the title) | Occurrences are the series (ADR 0017); copying keeps the history card's look | A copy referencing an uploaded cover keeps it after the series is purged only until the blob goes (§7.3): it then paints its colour |
| A15 | **Commands** `task.pickCover` "Set cover…" (also "Change cover…" when one is set), `task.setCover` (data, not listed in `⌘K`), `task.removeCover` "Remove cover"; no default shortcut | Invariant 2; a key is not worth a letter for a rare action (all single letters near it are taken or planned) | One keymap line if the owner wants one |
| A16 | **"Set cover…" opens the task editor (compact, or the open one) with the picker open** in a popover anchored to the editor's top; from `⌘K`, the row's context menu, the editor's `⋯` | One place for covers; the picker needs an anchor and the editor shows the result at once | None |
| A17 | **The editor shows a cover strip** at its top (120 px compact, 200 px full), its head buttons on 32 % black chips over a top scrim, the attribution at the bottom right, "Change" and "Reposition" at the bottom left on hover / focus-within (always on a coarse pointer); no strip and no empty placeholder when there is no cover | The large view is where attribution and repositioning make sense; no clutter for tasks without one | The strip pushes the editor's content 120 px down in compact mode (the popover grows) |
| A18 | **Attribution** "Photo by *Name* on *Unsplash*" (both linked, UTM `utm_source=todopia&utm_medium=referral`) in the **editor strip** and on the picker's hovered / focused tile; **not on cards, bars and rows** | A 20 px bar cannot carry a credit; the editor is where the photo is shown at size; the guideline does not address thumbnails (F8) | **Compliance risk** at Unsplash's production review: they may ask for a credit near every display. Fallback: a credit in the card's `title` tooltip and the row's, a two-line change |
| A19 | **Server proxy** `GET /api/covers/unsplash/search?q=&page=` (30 results, `content_filter=high`, `orientation=landscape`), the empty query answered with a fixed editorial query ("nature") — and `POST /api/covers/unsplash/use {photo_id, download_location}` (the download trigger) | The key stays on the server (F8); `high` keeps the picker safe for work; landscape suits wide cards; the empty state costs one request per cache period instead of one per open | Portrait-only photos are not offered (the user can search more specifically or upload) |
| A20 | **The proxy caches search answers 10 minutes in memory** (key `(normalized q, page)`, LRU 512 entries), **rate-limits each user to 30 searches a minute** (`platform/ratelimit`), and when Unsplash is out of quota (`403`, `X-Ratelimit-Remaining: 0`) answers **503** with `Retry-After` until the hour turns | Demo mode allows 50 requests an hour for the whole app, production 1 000 (F8): repeat searches must not spend them; one user must not exhaust them for all | Results are up to 10 minutes stale (immaterial for photos); a second server instance has its own cache (the known ADR 0002 seam) |
| A21 | **The client searches 400 ms after typing stops** (2+ characters) or on `Enter`; the next page loads on scroll to the grid's end (3 pages at most) | Search-as-you-type would burn the hourly quota | Slightly slower feedback than instant search |
| A22 | **The download trigger is fire-and-forget from the client after the `task.setCover` command ran**, one retry after 30 s; the server validates that `download_location` is `https://api.unsplash.com/photos/<photo_id>/download?…` with a matching id before calling it with the key | Required by the guideline at the moment of choosing (F8); validating the URL prevents the endpoint from being an open proxy (SSRF); the UI never waits for it | A choice made just before going offline may not be counted (best effort; logged) |
| A23 | **Server validation of an Unsplash cover**: `ref` is an `https://images.unsplash.com/` URL (≤ 512 bytes, no credentials, no fragment), `photo_id` and `author_username` match `^[A-Za-z0-9_-]{1,64}$`, `author_name` ≤ 128 runes, `color` is `#rrggbb`, focal point 0–100 | The cover is shown to every device of the workspace (and to shared members later): an arbitrary URL would let a client make other devices fetch any host (tracking pixels); the server has no other reason to trust it | A legitimate Unsplash URL on another host would be refused (none is returned by the API) |
| A24 | **Uploads wait for M5d**; until then the proto and planner know `COVER_SOURCE_UPLOAD` but the server rejects it (`CodeInvalid`) and the picker hides "Upload" | M5d builds blob storage and the presign path; nothing about uploads can be done well before it | None: the field is additive and already in place |
| A25 | **An uploaded cover is an attachment** (`kind = image`) of the task, referenced by id; it shows in the attachments list like any image, and any image attachment offers "Use as cover"; removing the cover keeps the attachment | One storage path, one quota, one purge, one offline queue (foundation §10.3); being honest about stored files; "use a screenshot as cover" comes free | Users may not expect a cover upload in the attachment list: a later additive `attachment.role` can hide it |
| A26 | **Requirements on M5d** (to be adopted in its spec): the client-made thumbnail is a WebP whose long side is **640 px** (it is the cover's card rendition); `GET /api/attachments/{id}/thumb` **streams** the thumbnail with `Cache-Control: private, max-age=31536000, immutable` (the content of an attachment id never changes) instead of the foundation's 302 to a presigned URL; the uploader paints from its local blob (an object URL) until the upload is `ready` | A 302 to a presigned URL changes every time, so hundreds of cards would re-download the cover on each render (no HTTP cache); thumbnails are small enough to proxy through the Go server; the uploading device must not wait for the network (invariant 1) | ≈ 30 KB per cover view through the CX23's bandwidth; full-size originals keep the 302 |
| A27 | **The colour of an upload** is computed on the client at upload from the 640 px thumbnail (mean of a 1 × 1 downscale, then clamped to lightness 0.25–0.75 in OKLCH) | The colour paints instantly on other devices before the thumbnail arrives; no server image processing (the CX23 runs no image library) | A muddy colour for very mixed photos (it is only shown briefly) |
| A28 | **CSP**: `img-src 'self' https://images.unsplash.com blob: data:` in the Caddyfile (and its test), added with the feature | F5: hotlinked covers are blocked in production otherwise; `blob:` serves the uploader's local preview (M5d) | None |
| A29 | **The picker is a lazy chunk** `cover-picker` (limit 6 KB gz), preloaded when the editor's `⋯` menu opens; the strip lives in the `task-editor` chunk; the shell gains only the cover's styles and a 20-line style helper (≤ 0.6 KB gz) | Shell headroom ≈ 1.9 KB (F7) | If the shell measure exceeds 0.6 KB: use the HANDOFF's reserve levers (sidebar tree keys, `TagGroupRow`) |
| A30 | **Covers in `⌘K` task rows and search results: none** in v1 | The palette and results are lists for finding; a thumbnail there adds network and decode for no navigation value | Users who recognise tasks by their photo; additive later |
| A31 | **A task's picker opens on its title** (owner, 2026-12-20): the field is filled with the title as a query (`model/cover-query`: links dropped, white space and newlines collapsed, trimmed, cut to the proxy's 100 runes by whole code points; fewer than two characters = the empty query), its text selected so typing replaces it, and that one search is sent at once (no debounce, A21 is for typing). The title is read once at open: a rename while the picker is open leaves the field alone. When the title finds nothing (Unsplash searches in English, so many titles do), the editorial grid loads beneath a quiet line "Nothing found for “title”" and the field keeps its text; this is the automatic first search only (a typed search that finds nothing says "No photos for “q”" as before), and a failed request keeps its error with no second request. What the person types wins: a stale answer is dropped (`seq`), and once they typed no fallback is sent. No translation and no automatic choice of a photo: the owner dropped the idea of automatic covers | A fitting cover is one click away without typing; the proxy, its cache and quota are unchanged (one extra request only when the title finds nothing) | The fallback costs a second request on a miss (a Russian title always misses); a title that finds irrelevant photos shows them (the person edits the field) |

### 3.3 Implementation amendments (2026-11-18)

Written when step 1 started, on `main` after the owner-feedback polish (`57c7c30`), while M5c reminders
(`m5c/reminders`, not yet merged) is built in parallel. They override the sections they name.

| # | Amendment | Why |
|---|---|---|
| B1 | **`Task.cover = 25`**, not 24 (§6.1, §13) | M5c takes `Task.reminders = 24` (and `UserSettings` 9–11; `title_case = 12` is on `main`). Field numbers are never reused (invariant 9) |
| B2 | **Migration `00014_task_cover.sql`** | `00012` is M5c's reminders, `00013` is `title_case` on `main`; goose applies out-of-order numbers only with `-allow-missing`, so M5c merges first (owner's order) and `00014` sorts after both |
| B3 | **No protocol version bump.** `sync/protocol.Version` / `MinVersion` stay as `main` has them (2 / 2 now; 3 / 2 after M5c) and the web's `PROTOCOL_VERSION` is unchanged | A client that does not know `cover` loses nothing: protobuf keeps unknown fields out of its model, every update is a masked patch (F4), so an old client never clears or overwrites a cover; its only gap is that a copy it makes (an occurrence completed or detached on an old client, A14) has no cover — cosmetic. M5b bumped because an old client would *corrupt* data (complete a whole series); M5c bumped for a server-side behaviour change while keeping minimum 2 |
| B4 | **ADR 0020** "Task covers" (§9) | M5c writes ADR 0018 (reminders) and ADR 0019 (the shell budget) |
| B5 | **Shell budget.** On `main` the shell budget is 150 KB gz and the shell is 149.98 KB, so the first commit of the branch frees real room (the `ui/icons.ts` split: icons used only by lazy chunks move out of the shell) before any cover UI; the cover's shell share stays ≤ 0.6 KB gz (A29) and the budget is not raised. M5c's ADR 0019 raises the budget to 160 KB with a per-milestone target; after merging M5c this feature's target is **M5c's end figure + 0.6 KB, stop at + 1.0 KB**. The levers M5c already uses (tree keys, `TagGroupRow`, calendar `Draft`) are not touched here | Owner: free room, do not raise budgets; ADR 0019 rule 3 (each milestone states a target and a stop) |
| B6 | **Configuration.** `TP_UNSPLASH_ACCESS_KEY` (optional; empty = not configured → the search endpoint answers 503 `{"error":"not_configured"}`, the trigger endpoint 202 and does nothing) and `TP_UNSPLASH_API_BASE` (default `https://api.unsplash.com`; tests point it at a fake). `make dev` already loads `server/.env.local` through air's `env_files` (gitignored by `*.local`); the owner puts the key there. `deploy/prod.env.example` names the variable without a value | The key is server-only (F8); tests and dev without a key must work |
| B7 | **The download trigger's URL check is against the configured API base**: scheme, host and port equal `TP_UNSPLASH_API_BASE`'s, path `/photos/<photo_id>/download`, no userinfo or fragment; the query is kept (A22) | In production that is `https://api.unsplash.com`; the fake Unsplash in tests has another origin, and an exception for tests would be a hole |
| B8 | **Error body distinguishes the two 503s**: `{"error":"not_configured"}` (no key; the picker says "Photo search is not set up") and `{"error":"unavailable"}` with `Retry-After` (quota); `502 {"error":"upstream"}`; `429` with `Retry-After` | The picker shows a different line for each (§7.1) |
| B9 | **The fake Unsplash**: a Go `httptest` server in the Go integration tests; for the web e2e a small Node HTTP server started by the Playwright global setup next to the Go server (`/search/photos`, `/photos/:id/download`, fixture JSON whose `urls.raw` are `https://images.unsplash.com/fixture-…` URLs), and `page.route("https://images.unsplash.com/**")` serves fixture JPEGs from `web/e2e/fixtures/covers/` (incl. a near-white one). No test reaches the internet | §11.1; deterministic offline e2e |
| B10 | **Uploads are out of this branch** (step 2, with M5d): the proto enum value and the server's refusal of `COVER_SOURCE_UPLOAD` ship (A24); the picker has no Upload tab | The owner's scope for this branch |
| B11 | **The cover jsonb holds `protojson` with proto field names, emitting unpopulated fields off**; the server re-encodes after validation (it never stores the client's bytes) | One canonical encoding; the CHECK caps the size (§6.2) |

## 4. The chosen look (by surface)

All covered surfaces layer, bottom to top: the stored colour (`--cover-color`), the photo at its focal point
(`background-size: cover`), the scrim, the theme dim. One element: no pseudo-element and no extra DOM on cards and
bars, so the layout and the number of layers are unchanged (§11.2).

| Surface | Look | Text and controls |
|---|---|---|
| Timed card | Full-bleed photo; the px-stop scrim (A1); the list's 3 px left edge; radius 6 px | Title white 600 with `0 1px 2px rgb(0 0 0 / .35)`; time `rgb(255 255 255 / .86)`; the checkbox restyled (A8); the one-line form and the checkbox rules unchanged |
| Header bar | Full-bleed photo; a uniform `.56` scrim (A2); the edge kept (cut bars keep their square cut) | As the card |
| Sidebar row | The row on the sidebar; a 112 px photo box at its right end, masked (A3, A4) | Unchanged: normal title, checkbox, actions |
| Task editor | A 120 / 200 px strip at the top, top and bottom scrims for its controls and the credit (A17, A18) | Head buttons on black-32 % chips; credit `rgb(255 255 255 / .9)` 11 px |
| Selected | Card / bar: ring + white inner ring (A6); row: the slot's tint, photo 90 % | — |
| Done / upcoming | The card's existing opacity and strike (A7); row photo 45 % | — |
| Overlapped (2–3 columns) | Same as a card: each column crops its own band of the photo at the focal point | The title ellipsizes as today |
| Before the photo loads, or offline without it cached | The stored colour under the scrim: reads as a dark-tinted card in the photo's colour | Same white text (contrast holds: the scrim was sized for white photos) |

CSS contract (shell; `features/calendar/Card.svelte`, `HeaderLanes.svelte`, `widgets/TaskRow.svelte`):

- The element gets class `cover` and inline `--cover-img: url(<rendition>)`, `--cover-color`, `--cover-x`, `--cover-y`
  from `coverStyle(cover)` (`model/cover.ts`), as `--surface` / `--edge` are set today.
- `--cover-dim` is a new token in `ui/tokens.css` (light 0, dark .15) — ours, like `--brand`.
- The scrim stops are fixed CSS (no container query, no JS per card).

## 5. Flows

### 5.1 Set a cover from Unsplash

1. "Set cover…" (`⌘K`, the row's context menu or `⋯`, the editor's `⋯`) → `task.pickCover {id}` opens the task's
   editor (compact unless the full one is open) and the picker popover anchored to the editor's top (A16).
2. For a task the picker opens on its title (A31): the field holds the title, selected, and the photos for it load at
   once. A list's picker, and a task whose title is empty or one character, open on the editorial grid (A19) instead.
   Tiles paint each photo's `color` at once, the 200 px rendition on top. Typing searches after 400 ms (A21);
   `Esc` closes the picker (the editor stays).
3. Hover or focus on a tile shows "Photo by *Name*" (A18). Click / `Enter` on a tile → `task.setCover {id, cover}`
   with `source = UNSPLASH`, `ref = urls.raw`, `photo_id`, `color`, `author_name`, `author_username`, focal 50 / 50.
   The editor's strip, the cards and the row show it in the same frame (the store change); one undo step.
4. Then, without awaiting: `POST /api/covers/unsplash/use` (A22). The picker stays open on the chosen tile (marked)
   so a second pick can replace it; `Esc` or a click outside closes it.

### 5.2 Upload (after M5d)

The picker's "Upload" tab: a drop zone and "Choose image…" (also paste). The client decodes the file, makes the
640 px WebP thumbnail and computes the colour (A27), creates the attachment through M5d's path (pending), and in
the same command sets the cover `{source: UPLOAD, ref: <attachment id>, color}`: one undo step for "add attachment +
set cover". The uploader's cards paint from the local blob immediately; other devices paint the colour until
`upload_state = ready` and the thumbnail URL answers. Offline: M5d's blob queue uploads later; the cover is already
synced as data. Any image attachment's menu offers "Use as cover" (`task.setCover` with that attachment).

### 5.3 Reposition

"Reposition" on the strip enters a mode: the cursor becomes `move`, a drag moves the focal point (the photo slides
under the strip), the arrow keys move it 5 % (`shift` 1 %), "Done" / `Enter` commits, `Esc` cancels. Each committed
move is `task.setCover` with the editor's session (ADR 0008 coalescing), so a repositioning session is one undo step.
During the drag only the strip moves its own `background-position`; the store, and so the cards and the row,
change once on commit (invariant 12's spirit).

### 5.4 Remove

"Remove cover" (picker header, `⌘K`, `⋯`) → `task.removeCover {id}` (mask `cover`, patch without a cover). Undo
restores the previous cover. An uploaded cover's attachment stays (A25).

### 5.5 Offline and local-first

- Reading never waits: a cover is task data in the store and paints its colour at once; the photo is a CSS
  background the browser fetches by itself (invariant 1).
- Setting a cover from Unsplash needs the network only for the search; the mutation goes through the outbox like
  any other. Offline, the picker shows "Photo search needs a connection" with the Upload tab still usable (after M5d).
- Images are cached by the browser's HTTP cache (a year for Unsplash renditions, F8; immutable for upload
  thumbnails, A26). No service worker cache is added for covers (M5c's service worker is for push).

## 6. Data model

### 6.1 Proto (`proto/todopia/sync/v1/entities.proto`, additive — invariant 9)

```proto
enum CoverSource {
  COVER_SOURCE_UNSPECIFIED = 0;
  COVER_SOURCE_UNSPLASH = 1;
  COVER_SOURCE_UPLOAD = 2;     // refused by the server until M5d (A24)
}

// TaskCover is a task's background photo. Replaced as a whole (one mask path, `cover`).
message TaskCover {
  CoverSource source = 1;
  // UNSPLASH: the photo's `urls.raw` (https://images.unsplash.com/..., with its ixid); renditions append
  // w/q/auto parameters to it. UPLOAD: the attachment id.
  string ref = 2;
  string color = 3;            // "#rrggbb", painted before the photo
  uint32 focus_x = 4;          // 0..100 (%); the client writes 50 by default
  uint32 focus_y = 5;
  string photo_id = 6;         // UNSPLASH only
  string author_name = 7;      // UNSPLASH only: the photographer's display name
  string author_username = 8;  // UNSPLASH only: profile https://unsplash.com/@<username>
}

message Task {
  ...
  TaskCover cover = 25;        // absent = no cover (24 is M5c's `reminders`, §3.3 B1)
}
```

### 6.2 Server

- Migration `00014_task_cover.sql` (expand only; §3.3 B2): `ALTER TABLE task ADD COLUMN cover jsonb` (null = none),
  `CHECK (cover IS NULL OR (jsonb_typeof(cover) = 'object' AND octet_length(cover::text) <= 2048))`.
- `sync/entity/task.go`: mask path `cover` (create and update); the column holds the message as JSON with the proto
  field names (`protojson`, `UseProtoNames`), so the row round-trips byte-stable for the convergence test.
- `planner/task`: `validateCover` (A23; UPLOAD refused until M5d, then `ref` must be a live image attachment of the
  same workspace). No normalization. Trash, restore and purge carry the field with the row; nothing to clean up for
  Unsplash covers.
- Server-only: the Unsplash cache and rate limits are in memory (A20); nothing new is stored.

### 6.3 Client

- `model/cover.ts` (layer 3, new): `coverStyle(cover): string` (the inline custom properties), `coverUrl(cover,
  size: "card" | "editor" | "tile")` (Unsplash: `ref` + `&w=…&q=60&auto=format`, keeping the existing query;
  upload: `/api/attachments/<id>/thumb`), `unsplashCredit(cover)` (the UTM links), `clampFocus`.
- The store's `Task` gains `cover?: TaskCover` from the generated types; `lookOf` (calendar) and `TaskRow` read it.

### 6.4 Sync and undo

A cover change is one `OP_UPDATE` with mask `["cover"]` (invariant 3); its inverse is the previous cover (the
runner's generic inverse, ADR 0004). Conflicts: last writer wins on the whole cover (A12). Delete beats update as
for every field. The convergence test's random task mutations gain random covers (set, replace, clear).

## 7. Server API

### 7.1 `GET /api/covers/unsplash/search?q=<text>&page=<1..3>`

Authenticated (session cookie, as `/api/*`). `q` trimmed, ≤ 100 runes; empty → the editorial query. Calls
`GET https://api.unsplash.com/search/photos?query=…&page=…&per_page=30&orientation=landscape&content_filter=high`
with `Authorization: Client-ID <TP_UNSPLASH_ACCESS_KEY>` and `Accept-Version: v1`, timeout 5 s. Answers JSON:

```json
{ "photos": [ { "id": "…", "raw": "https://images.unsplash.com/photo-…?ixid=…", "color": "#c98a5a",
                "width": 6000, "height": 4000, "alt": "…", "author_name": "…", "author_username": "…",
                "download_location": "https://api.unsplash.com/photos/…/download?ixid=…" } ],
  "total_pages": 12 }
```

Errors: `400` (bad `page`), `429` (per-user limit, `Retry-After`), `503` (Unsplash quota exhausted or not configured:
`{"error": "unavailable"}`, `Retry-After`), `502` (Unsplash failed). Without a configured key (dev without the
owner's key, tests) the endpoint answers 503 and the picker says "Photo search is not set up".

### 7.2 `POST /api/covers/unsplash/use` — `{ "photo_id": "…", "download_location": "…" }`

Validates (A22), answers `202` at once, then calls `download_location` with the key in the background (bounded:
one in flight per user, a 5 s timeout, errors logged). Per-user limit 60 a minute.

### 7.3 Layering

- `platform/unsplash` (layer 1, new): the HTTP client (search, track), the key from `platform/config`
  (`TP_UNSPLASH_ACCESS_KEY`, optional; `TP_UNSPLASH_API_BASE` for tests, default `https://api.unsplash.com`), the
  response mapping, the quota state from `X-Ratelimit-Remaining`.
- `api/coverapi` (layer 6, new): the two handlers, the cache (A20), the per-user limits via `platform/ratelimit`.
- `planner/task`: validation (A23). Both new packages go into the layering table (`internal/platform/arch/layering`,
  depguard) with their `AGENTS.md`.
- The upload half lives in M5d's `api` / `platform/blob`; a purged task purges its attachments (and so an uploaded
  cover's blob) by M5d's rules; a copy that still references it then paints its colour (A14).

## 8. Client UI

### 8.1 Commands (`lib/commands`; invariant 2)

| Id | Title | Args | Available when | Notes |
|---|---|---|---|---|
| `task.pickCover` | "Set cover…" / "Change cover…" | `{id}` | a live task (the selection, else the open editor's) | Opens the editor + picker (A16); in `⌘K`, the task menu (`taskMenuEntries`, so the row's context menu and the editor's `⋯`) |
| `task.setCover` | "Set cover" | `{id, cover, session?}` | a live task | Data command; not listed in `⌘K` (needs a photo); the picker, reposition and "Use as cover" run it |
| `task.removeCover` | "Remove cover" | `{id}` | the task has a cover | In `⌘K` and the task menu |

The picker's search typing, tabs and paging are local UI state, not commands (as M4b A20).

### 8.2 Components

- `features/calendar/Card.svelte`, `HeaderLanes.svelte`: the `cover` class and `coverStyle` (§4); the aria-label is
  unchanged (the photo is decorative; its credit is in the editor).
- `widgets/TaskRow.svelte`: the photo box (a `::before` of the row, so no new element) and the title's margin (A3).
- `widgets/TaskEditor.svelte` (lazy chunk): the strip, its controls, the credit, Reposition (§5.3).
- `widgets/cover/CoverPicker.svelte` (lazy chunk `cover-picker`, facade `widgets/cover-picker.ts` like
  `list-picker.ts`): tabs "Unsplash" / "Upload" (the latter after M5d), the search field, a 3-column grid of 3:2
  tiles (windowing unnecessary at ≤ 90 tiles), the credit on hover / focus, "Remove cover" in its header; the grid
  is a list of buttons walked by arrow keys; "Photos from Unsplash" links to Unsplash with the UTM.
- `lib/sync/photos.ts` (layer 2, new): `searchPhotos(q, page, signal)` and `usePhoto(photo)` over the sync layer's
  authenticated HTTP helper (its 401 / 403 handling); a search is not user data, so awaiting it is allowed
  (invariant 1 is about the store).

### 8.3 Accessibility

The photo is decorative on cards, bars and rows (no alt text; the task's name is unchanged). The editor's strip has
`role="img"` named "Cover photo by *Name*" (or "Cover photo" for an upload); the photo's `alt_description` is not
stored.
The picker's tiles are buttons named "Photo by *Name*: *alt description*". Reposition is keyboard-operable (§5.3).
White text on covers keeps ≥ 4.5:1 on the measured photos (§3.1); `prefers-contrast: more` raises the scrim to
`.7` (one media query).

## 9. ADR and foundation amendments

**ADR 0020 "Task covers"** (§3.3 B4) (proposed, written with the implementation): the cover field and its single mask path,
hotlinking and the server-side Unsplash proxy (keys, cache, limits, download trigger), the CSP `img-src`, and the
requirements on M5d (A26: stable, cacheable thumbnail URLs instead of the 302 for thumbnails). Foundation notes:
§5.1 `task.cover`; §10.3 the thumbnail serving rule; §11 the CSP line.

## 10. What the owner must provide, and when

1. **An Unsplash developer account and an application** at <https://unsplash.com/oauth/applications>, named
   "todopia" (the name becomes `utm_source`; it must not contain "Unsplash"), accepting the API Terms. Unsplash
   issues an **Access Key** (and a Secret Key we do not use). Put the Access Key in `server/.env.local` as
   `TP_UNSPLASH_ACCESS_KEY=…` (never committed; gitleaks guards). **When:** before the feature's manual check — the
   automated tests run against a fake Unsplash server and need no key. Demo mode (50 requests / hour) is enough for
   development.
2. **Apply for production** (1 000 requests / hour) **before the public launch**, from the application's page, with
   screenshots of the picker's and the editor's attribution and a note on the download trigger (Unsplash rejects
   applications that do not show every guideline). If Unsplash asks for credits on cards (A18), that is a small change.
3. Nothing for uploads beyond M5d's own inputs (local MinIO needs none; R2 credentials at production time).

## 11. Testing and budgets

### 11.1 Tests

- **Go unit** (`planner/task`): cover validation (each A23 rule, UPLOAD refused, sizes); `platform/unsplash` mapping
  of a recorded search response; the download URL validation (id mismatch, other hosts, userinfo, fragments).
- **Go integration**: `api/coverapi` against an `httptest` fake Unsplash (`TP_UNSPLASH_API_BASE`): the
  `Client-ID` header, the cache (one upstream call for two identical searches), the per-user limit, quota
  exhaustion → 503 with `Retry-After`, no key → 503, the trigger call; `sync/entity` round-trip of `cover`; the
  convergence test with covers.
- **Web unit** (Vitest): `model/cover` (URL building keeps `ixid`, sizes, credit links with UTM, focus clamping,
  `coverStyle`), the commands (availability, inverse, coalescing of a reposition session).
- **Browser tests** (Vitest browser mode): `Card`, `TaskRow`, `HeaderLanes` with a cover (class, custom
  properties, checkbox variables); `CoverPicker` (search debounce, keyboard grid, credit on focus).
- **e2e** (Playwright, Chromium + WebKit for the calendar): set a cover from `⌘K` through the fake proxy (routes
  `images.unsplash.com` to local fixture images, so e2e stays offline and deterministic); cards, bar and row show it;
  undo / redo; remove; reposition by keys; reload keeps it; another device (second context) receives it; offline
  (images aborted) shows the colour; the CSP test in `deploy/test-caddy.sh` checks `img-src`.
- **Visual check by the controller and the owner**: the prototype's screenshots are the reference.

### 11.2 Budgets (foundation §12.1; client budgets on the production runtime, ADR 0009)

| Budget | Target | How |
|---|---|---|
| Calendar drag, zoom, commit | unchanged (no frame > 20 ms; drop p95 ≤ 16 ms) with **one in eight** of the 500 week tasks covered (20 distinct photos) | `calendar-budget.spec.ts` with a cover seed; images served locally |
| Stress (non-binding): every card covered | recorded, not binding | as above; if real use shows dropped zoom frames, the lever is `background-size: 100% auto` (the photo fitted to the width, so a zoom does not rescale it; measured no worse, §3.1) |
| Sidebar "one change" | unchanged (4 ms p95) with covered rows | existing budget, covered seed |
| Picker | open → painted ≤ 16 ms after its chunk loaded; a keystroke never blocks (search is async) | browser test |
| Shell | ≤ 150 KB gz; the cover's shell share ≤ 0.6 KB gz | `size-limit` |
| `cover-picker` chunk | ≤ 6 KB gz | new `size-limit` entry |
| `task-editor` chunk | stays ≤ 12 KB gz (the strip ≈ +0.8 KB) | existing entry; re-measure |
| Server | search p50 ≤ 5 ms on a cache hit; the proxy adds ≤ 10 ms to Unsplash's own latency | Go benchmark / integration timing |

## 12. Size plan

Shell (148.07 KB today): cover CSS in three components (≈ 0.35 KB gz), `model/cover.ts` style helper (≈ 0.15 KB),
the three command definitions (≈ 0.1 KB) → ≈ 0.6 KB, leaving ≈ 1.3 KB for M5c / M5d. The picker (search field, grid,
paging, upload tab later) is its own chunk; the editor strip and reposition go into the existing `task-editor`
chunk. If the shell share overshoots, move the command titles' "Change cover…" variant logic into the picker chunk
and use the HANDOFF's reserve levers.

## 13. Layering and files

| Where | Layer | New / changed |
|---|---|---|
| `proto/todopia/sync/v1/entities.proto` | — | `CoverSource`, `TaskCover`, `Task.cover = 25` |
| `server/migrations/00014_task_cover.sql` | — | new |
| `server/internal/platform/unsplash/` | 1 platform | new (+ `AGENTS.md`, layering table) |
| `server/internal/platform/config` | 1 | `TP_UNSPLASH_ACCESS_KEY`, `TP_UNSPLASH_API_BASE` |
| `server/internal/planner/task` | 3 planner | cover validation |
| `server/internal/sync/entity/task.go` | 4 sync | mask path `cover` |
| `server/internal/api/coverapi/` | 6 api | new (+ `AGENTS.md`, layering table, router) |
| `deploy/Caddyfile`, `deploy/test-caddy.sh` | — | `img-src` |
| `web/src/lib/model/cover.ts` | 3 model | new |
| `web/src/lib/model/cover-query.ts` | 3 model | new (A31): a task's title as the picker's first query |
| `web/src/lib/sync/photos.ts` | 2 sync | new |
| `web/src/lib/commands` | 4 | three commands, `taskMenuEntries` |
| `web/src/lib/ui/tokens.css` | 2 ui | `--cover-dim` |
| `web/src/lib/features/calendar/Card.svelte`, `HeaderLanes.svelte` | 6 | cover look |
| `web/src/lib/widgets/TaskRow.svelte`, `TaskEditor.svelte`, `cover/CoverPicker.svelte`, `cover-picker.ts` | 5 | row, strip, picker (lazy) |
| `web/.size-limit.json` | — | `cover-picker` entry |

## 14. Later (seams)

List covers (a list default the tasks inherit, A13); covers in `⌘K` rows and search results (A30); `blur_hash` for
a richer first paint (A11); width-bucketed renditions for Day view (A10); a credit tooltip on cards if Unsplash asks
(A18); a gradient / colour "cover" without a photo; hiding cover uploads from the attachment list (A25).

## 15. Definition of done

- [ ] Cards, bars, rows and the editor look as the prototype's treatment (e) in light and dark (owner's visual check
      in Chrome and Safari); the selected, done, upcoming and overlapped states as §4.
- [ ] Contrast: the e2e fixture photos (incl. a near-white one) and a photo of pure white measure ≥ 4.5:1 under titles
      (a browser test reusing the prototype's canvas method).
- [ ] Unsplash: search through the proxy only; the key only on the server; hotlinked `urls.raw` renditions; the
      download trigger on each choice; the credit with UTM links in the editor and the picker.
- [ ] Commands "Set cover…", "Remove cover" in `⌘K` and the task menu; one undo step per change and per reposition
      session.
- [ ] A cover change is a mutation with mask `cover`; the convergence test covers it; `buf breaking` passes.
- [ ] Offline: a covered card paints its colour without the network; a cached photo shows offline.
- [ ] CSP allows `images.unsplash.com`; the Caddy test checks it.
- [ ] Budgets §11.2 pass; shell ≤ 150 KB gz; `cover-picker` ≤ 6 KB gz.
- [ ] Layering tables and every touched `AGENTS.md` updated; ADR 0020 written.
- [ ] Uploads: shipped with or after M5d, meeting A25–A27.

## 16. Implementation plan outline

Two steps. **Step 1 (Unsplash covers) can ship any time after M5c without M5d; step 2 (uploads) ships with or
after M5d.** A full plan (`docs/plans/…-task-cover.md`) is written before execution, per the HANDOFF process.

Step 1 — Unsplash covers:

1. Proto `TaskCover` + `Task.cover`, `make gen`; migration `task.cover jsonb`; `sync/entity` mask path; planner
   validation (UPLOAD refused); unit + integration tests; convergence test with covers.
2. `platform/unsplash` client + config; `api/coverapi` search and use endpoints with cache, per-user limits, quota
   handling; fake-Unsplash integration tests; layering tables and `AGENTS.md`.
3. Caddyfile CSP `img-src` + Caddy test.
4. Web: `model/cover.ts`, `--cover-dim` token, `Card` / `HeaderLanes` / `TaskRow` cover looks (shell), browser tests,
   size check.
5. Web: commands `task.pickCover`, `task.setCover`, `task.removeCover`, task menu entries, `lib/sync/photos.ts`.
6. Web: `CoverPicker` lazy chunk (search, grid, credit, remove) and the editor strip with Reposition; `size-limit`
   entries.
7. e2e (fixture images, fake proxy), calendar and sidebar budgets with a cover seed, the contrast browser test;
   ADR 0020, foundation notes, `AGENTS.md` status; owner's visual check with a real key.

Step 2 — uploads (after M5d): the Upload tab (drop, choose, paste), thumbnail + colour on the client (A27), the
combined "attachment + cover" command, "Use as cover" on image attachments, planner validation of UPLOAD refs, the
thumbnail endpoint's caching (A26, adopted in M5d's spec), e2e against local MinIO.
