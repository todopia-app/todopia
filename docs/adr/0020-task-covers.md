# ADR 0020 — Task covers: one cover field, a server-side Unsplash proxy, hotlinked photos

- **Status:** proposed 2026-11-18 (task covers, step 1; built in parallel with M5c under the owner's approval of the
  spec; the agent's decisions await the owner's review). Amends §5.1, §10.3 and §11 of the
  [foundation design](../specs/2026-11-11-foundation-design.md).
- **Context:** [task cover spec](../specs/2026-11-17-task-cover-design.md) (decisions A1–A30, implementation
  amendments B1–B11), [plan + as-built](../plans/2026-11-18-task-cover.md#as-built-deviations); the owner's request
  (a TickTick-like photo as a task's background in the calendar and the sidebar); Unsplash's API guidelines and terms
  (spec F8); root `AGENTS.md` invariants 1, 3, 4, 7, 9.
- **Amended by** [list covers](../specs/2026-11-23-list-covers-design.md) (2026-11-23, no ADR of its own): a list reuses
  `TaskCover` as `List.cover = 13`, its tasks show it unless they have their own, and `COVER_SOURCE_NONE = 3` on a task
  hides its list's cover (protocol version 7).

## Context

A cover is a photo shown as a task's background on its calendar cards, header bars, sidebar row and in the task
editor. The photos come from Unsplash (uploads follow with M5d attachments). Four facts make this a foundation
question rather than a field:

1. **The data must merge like every other field.** A cover is a photo, its credit, its colour and a focal point
   that belong together; field-level last-writer-wins on four paths could mix two covers.
2. **Unsplash requires a server.** The Access Key must stay private (no client calls with it), every choice must
   trigger the photo's download endpoint, and the demo quota (50 requests an hour for the whole app; 1 000 after
   approval) cannot be spent by every keystroke of every user.
3. **Unsplash requires hotlinking.** Photos must be shown from the `images.unsplash.com` URLs the API returns, so
   devices fetch a foreign host the production CSP (`default-src 'self'`) refuses today.
4. **A cover URL is shown to every device of the workspace.** An arbitrary URL in synced data would let one client
   make other devices fetch any host (tracking) or break out of a CSS `url()`.

## Decision

1. **One field, one mask path.** `Task.cover = 25` (`TaskCover`: source, ref, color, focus x/y, photo id, author
   name and username; enum `CoverSource` with `UPLOAD` reserved and refused until M5d). The server stores it in
   `task.cover jsonb` (migration 00014) as canonical `protojson` it re-encodes after validation, never the client's
   bytes; a CHECK caps it at 2 KB. A cover change is one `OP_UPDATE` with mask `["cover"]`; LWW and "delete beats
   update" apply to the cover as a whole. No protocol bump: a client that does not know the field never clears it
   (masked patches), its only gap is a copy without a cover.
2. **The server validates covers strictly** (`planner/task.ValidateCover`): `https://images.unsplash.com/…` only,
   URL-safe characters only (no quote, backslash, parenthesis, space or control character), bounded lengths, an
   id / username pattern, `#rrggbb`, focus 0–100. Clients still escape the URL in CSS.
3. **A server-side Unsplash proxy** (`platform/unsplash`, `api/coverapi`): `GET /api/covers/unsplash/search`
   (session required; per-user 30 a minute; a 10-minute LRU cache of 512 pages keyed by the normalized query and
   page; pages 1–3; landscape, `content_filter=high`; quota exhaustion → 503 `unavailable` with `Retry-After` until
   the next hour; no key → 503 `not_configured`) and `POST /api/covers/unsplash/use` (Origin-checked; 202 at once;
   the trigger runs in the background, one in flight per user, only for a `download_location` on the configured API
   origin with the photo's id). Proxied photos the planner would refuse are dropped, so every photo shown can be
   set. The key is read only by `platform/config` (`TP_UNSPLASH_ACCESS_KEY`), redacted from every print, never sent
   to clients; `TP_UNSPLASH_API_BASE` points tests at a fake.
4. **Hotlinked renditions, cached by the browser.** One 480 px rendition per cover serves cards, bars and rows; the
   editor strip uses 1080 px; picker tiles 200 px — all `urls.raw` plus `w`, `q`, `auto=format`. The stored colour
   paints first. `images.unsplash.com` answers with a year-long `Cache-Control`, so covers show offline once seen; no
   service-worker cache.
5. **CSP:** `img-src 'self' https://images.unsplash.com blob: data:` (the Caddyfile and its test).
6. **Attribution** ("Photo by *Name* on *Unsplash*", UTM-tagged links) in the editor strip and on the picker's
   hovered or focused tile, and a "Photos from Unsplash" link in the picker; none on cards, bars and rows.
7. **Requirements on M5d** (spec A25–A27): an uploaded cover is an image attachment; its 640 px client-made WebP
   thumbnail is served by a stable, cacheable URL (`Cache-Control: private, max-age=31536000, immutable`) instead of
   the foundation's 302 to a presigned URL, so hundreds of cards do not re-download it.

## Consequences

- One more synced field and an external dependency that only the picker needs; the calendar, the sidebar and the
  editor never wait for it (invariant 1): a missing photo paints its colour.
- The demo quota is shared by all users until Unsplash approves production; the cache and the per-user limit keep a
  single user from exhausting it, and the picker says so when it is. The production application needs screenshots
  of the attribution and a note on the download trigger.
- A second server instance has its own cache and limits (the ADR 0002 seam).
- Unsplash may ask for a credit near every display at the production review; the fallback (a credit in the card's
  and the row's tooltip) is a two-line change.
- Foundation notes: §5.1 `task.cover`; §10.3 thumbnails served cacheable (for M5d); §11 the CSP line.
