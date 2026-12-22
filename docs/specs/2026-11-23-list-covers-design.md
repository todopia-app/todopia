# List covers — Design

Status: built on `feat/list-covers` (2026-11-23; awaiting the owner's check and merge; shell 177.80 of 178 KB gz,
[ADR 0040](../adr/0040-shell-budget-178-kb.md)); design 2026-11-23, agreed with the owner in a brainstorm (every **[owner]** line below is the owner's choice;
**[agent]** lines are the agent's calls, which the owner read and accepted, "все ок"). Builds on task covers
([spec](2026-11-17-task-cover-design.md), [ADR 0020](../adr/0020-task-covers.md)), whose decision A13 named this
extension ("a per-list default is a later additive field `list.cover`, falling back on the task's").

## 1. Intent

The owner: a list can have a picture, and every task of that list shows it; a task that gets its own picture shows its
own instead. **[owner]**

Why: setting the same photo on every task of a list by hand is tedious, and a list's photo makes its tasks
recognisable on the calendar at a glance. The calendar is where the photo matters most; the sidebar must stay clean
(the owner's standing rule since the M5 brainstorm).

### Goals

- A list cover (an Unsplash photo, picked with the existing cover picker) shown on the calendar cards and header bars of
  every task of the list that does not override it.
- A task chooses one of three cover states **[owner, option Б]**:
  - **as the list** (the default): the list's cover, or nothing if the list has none;
  - **own**: its own photo, whatever the list has;
  - **none**: a plain card even when the list has a cover.
- A synced appearance setting for how covers look in the sidebar: **Photo** (today's task-row look, the default) or
  **Thumbnail** (a small crisp photo capsule), applied to list rows and task rows alike **[owner]**.

### Non-goals

- **No inheritance between nested lists** **[owner, option А]**: a sub-list without its own cover shows none, whatever
  its parent has; lists have two states (a cover or none), not three.
- No uploaded photos (task cover uploads are still a separate follow-up, HANDOFF ruling R-C1; list covers follow them
  when they land).
- No focal point for list covers in this step **[agent]**: a list has no editor to reposition in, so its cover is
  centred (50 / 50). Additive later.
- No covers in search results, the palette or the trash (as for task covers).

### Anti-goals

- A sidebar turned into a column of identical photos. Task rows that inherit the list's cover **do not repeat it** in
  the sidebar **[agent]**; only a task's own cover shows on its row.
- Losing list identity on the calendar: the list's 3 px colour edge stays on covered cards and bars (as today).
- A task that silently keeps a stale copy of the list's photo: inheritance is live, never a copy.

## 2. How it works today [finding]

- `Task.cover = 25` is a `TaskCover` message under one mask path `cover`, replaced as a whole (LWW per field); the server
  stores it in `task.cover jsonb` (migration 00014, CHECK ≤ 2 KB) after `planner/task.ValidateCover` (Unsplash URL only,
  strict characters, colour, focus 0–100; `COVER_SOURCE_UPLOAD` refused).
- The client paints covers from inline custom properties (`model/cover.ts` `coverStyle`): calendar cards
  (`features/calendar/Card.svelte`) and bars (`HeaderLanes.svelte`) read `lookOf(engine, id).cover`
  (`calendar-state.svelte.ts`), which already reads the task's list for its hue; sidebar rows (`widgets/TaskRow.svelte`)
  read `task.cover` and paint the 112 px faded photo at the right end (spec A3, A4); the editor strip
  (`widgets/cover/EditorCover.svelte`, `CoverControls.svelte`) offers Change and Reposition.
- Commands: `task.pickCover` ("Set cover…" / "Change cover…"), `task.setCover` (data), `task.removeCover`
  (`commands/defs/task.ts`). The picker (`widgets/cover/CoverPicker.svelte`, a lazy chunk) takes a `task`, runs
  `task.setCover` and then fires the Unsplash download trigger (`POST /api/covers/unsplash/use`).
- Repeat completion / detach (`model/repeat.ts`) and duplicate (`model/duplicate.ts`) copy the task's `cover` field.
- `List` (proto) has fields 1–12; `ListRow.svelte` is a fixed-height pill (32 / 44 px; the sidebar windows rows by one
  height): chevron, colour dot, name, open count, a hover `+` and `⋯`.
- Synced settings follow one pattern (cursor size, commit `792a6966`): an enum field on `UserSettings`, a migration on
  `user_settings`, `planner/settings` validation, `sync/entity/user_settings.go`, `model/settings.ts`, a
  `settings.*` command (not undoable, ADR 0011) in `commands/defs/settings.ts`, a row in
  `features/account/AppearanceSection.svelte`.
- Protocol version 6 (`server/internal/sync/protocol`, `MinVersion` 6).
- **Shell budget: 176.83 of 177 KB gz** on `main` (after list multi-selection, ADR 0039). There is no headroom.

## 3. Approaches

### 3.1 Where the three task states live — chosen: inside the one cover field **[agent, approved by the owner]**

| Approach | Verdict |
|---|---|
| **One field.** `Task.cover` absent = as the list; a photo = own; a new `COVER_SOURCE_NONE` = none. `List.cover` is the same message. The client resolves at render: the task's cover if set (NONE paints nothing), else the list's. | **Chosen.** One mask path, so two devices cannot produce a contradictory state; changing the list's photo is one mutation and every inheriting card re-renders. |
| A separate `cover_mode` field beside `cover` | Two paths merge independently: one device sets "none" while another sets a photo, and the task ends up "none with a photo". |
| Copy the list's photo into each task | Changing the list's photo rewrites hundreds of tasks; "own" and "inherited" become indistinguishable. |

### 3.2 How a list row shows its cover — chosen: both looks, a setting picks **[owner]**

Mockups compared four looks for the list row (`.superpowers/brainstorm/…/list-row-ad.html`, not committed):

| Look | Verdict |
|---|---|
| **A. Photo** — the task row's treatment: a 112 px photo at the right end, fading in from the left | **Default.** Atmospheric, consistent with today's task rows. |
| **D. Thumbnail** — a crisp 36 × 20 photo capsule at the right end, for list rows and task rows alike | **The setting's alternative.** The cleanest: name and count always on the sidebar's own background. |
| B. A thumbnail in place of the colour dot | Dropped: too small to read on light or busy photos. |
| C. The whole row is the photo under a scrim | Dropped: a sidebar with several covered lists becomes loud. |

The owner liked A and D both and chose A as the default with D in settings, "in case someone prefers D".

## 4. Design

### 4.1 Data and protocol (additive only; `buf breaking` passes)

```proto
enum CoverSource {
  ...
  COVER_SOURCE_NONE = 3; // a task's explicit "no cover" (shows nothing even when its list has one); refused on a list
}
message List {
  ...
  TaskCover cover = 13; // the list's cover; absent = none. The message keeps its name (proto is additive only).
}
enum SidebarCovers {
  SIDEBAR_COVERS_UNSPECIFIED = 0; // = PHOTO
  SIDEBAR_COVERS_PHOTO = 1;
  SIDEBAR_COVERS_THUMBNAIL = 2;
}
message UserSettings {
  ...
  SidebarCovers sidebar_covers = 25;
}
```

- A `NONE` cover carries no other field (empty ref, colour, ids, focus 0).
- **Protocol version 7**, `MinVersion` 7: a v6 client would read a `NONE` task cover as a cover with an unknown source
  and paint an empty scrimmed card, so it must update first (as the earlier bumps did). The Android client's branches
  speak v6 and adopt v7 when they merge.
- Migration **00030** (or the next free number when built): `list.cover jsonb` with the same shape CHECK as
  `task.cover` (object, ≤ 2048 bytes); `user_settings.sidebar_covers smallint NOT NULL DEFAULT 1` (mirror cursor size's
  column and validation: 1–2 accepted, 0 read as the default).

### 4.2 Server

- The cover type and its validation move out of `planner/task` into a new pure package **`planner/cover`**
  (`Cover`, `Source`, `Validate`) used by `planner/task` and `planner/list` **[agent]**; add it to the layering table and
  to `planner/AGENTS.md`. `planner/task.ValidateCover` callers (`api/coverapi` filtering search results) move to it.
- A task accepts `NONE` (no other field set); a list refuses `NONE` (`CodeInvalid`): a list has a cover or none.
- The Inbox may have a cover (like its colour: only its name, parent and kind are immutable).
- `sync/entity/list.go`: `cover` joins `listMask`, replaced as a whole (no cover in the patch clears it), stored and
  read as canonical protojson like the task's; snapshot, bootstrap and change encoding carry it.
- The Unsplash download trigger is unchanged: the picker fires it after a list's cover is set too.
- Trash and purge need nothing new: the cover is a column of the list row and goes and comes back with it.
- Tests: `planner/cover` unit (every existing rule, NONE accepted for tasks with empty fields, refused with any field
  set, refused for lists); `sync/entity` list cover integration (create, update, clear, mask); `planner/settings` and
  the user-settings integration for `sidebar_covers`; extend `convergence_cover_integration_test.go` with list covers
  and NONE task covers.

### 4.3 Client: resolution

- `model/cover.ts` gains `shownCover(task, list): TaskCover | undefined` — the task's cover if it is a photo, nothing if
  it is `NONE`, else the list's cover. It is the only place the rule lives.
- Calendar: `lookOf` returns `shownCover(task, list)` (it already reads the list for the hue, so a list's cover change
  re-renders exactly that list's cards; no extra cost per card). A series' occurrences follow the series as today.
- Sidebar task rows show **only the task's own photo** (`task.cover` when it is a photo); inherited covers and `NONE`
  show nothing there.
- The editor strip shows the cover the cards show (`shownCover`), credit included. For an inherited cover it offers
  **Change** (sets an own photo) and no Reposition **[agent]**: the photo belongs to the list.
- Copies (repeat completion / detach, duplicate) keep copying the `cover` field as it is: absent stays "as the list",
  `NONE` stays none.
- A subtask is in its parent's list (server `Normalize`), so it inherits the list's cover, not its parent task's.
- Notes are never on the calendar; their editor strip follows the same rule.

### 4.4 Client: commands (invariant 2; titles as listed)

Lists (the list row's `⋯` menu, its context menu, `⌘K`):

- `list.pickCover` — "Set cover…" / "Change cover…" (when the list has one): opens the cover picker for the list.
- `list.setCover` (data, not listed in `⌘K`) — one mutation, mask `["cover"]`, focus 50 / 50.
- `list.removeCover` — "Remove cover", available when the list has a cover.

Tasks (changed or new):

- `task.pickCover` — title "Change cover…" whenever a cover is shown (own or inherited), else "Set cover…".
- `task.removeCover` — "Remove cover", available whenever a cover is shown. It writes `NONE` when the task's list has a
  cover, and clears the field (absent) when it does not **[agent]**: storing `NONE` under a list without a cover would
  later hide a cover the user adds to the list, which nobody asked for.
- `task.useListCover` — "Use list cover": clears the field (back to "as the list"). Available only when the task's
  field is set (own or `NONE`) and its list has a cover. Shown in the task menu, the editor's cover controls and `⌘K`.
- Set forms for a multi-selection follow ADR 0023 (one undo step per bulk action) where the task commands already
  have them.

Every cover change is one undo step (the runner computes the inverse).

The picker (`CoverPicker.svelte`) takes a target — a task or a list — instead of a task, and runs the matching
`*.setCover`.

**Where the picker opens for a list [agent, from the builder check].** Today the picker is anchored by the task
editor (`task.pickCover` opens the editor with `cover: true`); a list has no editor. `list.pickCover` therefore:

- reveals the list's row first (shows the sidebar if hidden, leaves search, switches the right panel from the backlog
  to the lists, expands collapsed ancestors, scrolls the row into view), then opens the picker as a `Popover` anchored
  under that row — from the row's `⋯` menu, its context menu and `⌘K` alike;
- on a narrow layout does the same in the lists pane (the reveal shows it); a task's picker lives in the editor's
  sheet, which a list does not have (corrected while planning).

This needs one new `UiPorts` method (open the cover picker for a list) and a small host in `app/` that lives in the
picker's existing lazy chunk, so the shell gains only the port's call.

**A task's `NONE` under a list without a cover [agent, from the builder check].** A move to a list without a cover, or
`list.removeCover`, can leave a task's `NONE` where nothing would show anyway. It stays as it is: `NONE` means "this
task shows no cover even when its list has one", which is still true, and the moment the list (again) has a cover the
task shows plain and offers "Use list cover". No move command, server normalization or list command touches tasks'
covers. The `task.removeCover` rule above only avoids *creating* a `NONE` nobody needs.

**Credit for a list's photo [agent, from the builder check].** As for task covers (ADR 0020 §6): none on rows, cards
and bars; the credit shows on the picker's tiles and in the editor strip of a task that shows the list's photo. If
Unsplash's production review asks for a credit near each display, ADR 0020's fallback (a tooltip on cards and rows)
covers list rows too.

### 4.5 Client: the sidebar setting

**Removed on every client 2026-12-22 [owner]:** a thumbnail is too small to make out, so a cover is always the photo and there is
nothing to choose: no setting, no command. A stored `sidebar_covers` is neither read nor written; the field stays (the
proto is additive only).

- `settings.sidebarCovers` — "Sidebar covers: Photo" / "Sidebar covers: Thumbnail" in `⌘K`, a "Sidebar covers" row
  (Photo / Thumbnail) in Settings → Appearance; synced, not undoable (ADR 0011), as cursor size.
- The setting is applied as one attribute on a sidebar ancestor (e.g. `data-sidebar-covers="thumbnail"`), so rows
  carry no per-row logic and CSS picks the look.

### 4.6 Look

**Removed on every client 2026-12-22 [owner]: no cover on a sidebar row (the phones' Tasks screen) at all**, a list's or a task's. A list is for scanning: a
96–112 px strip, dimmed and masked, cannot be made out and lifts a covered row over its neighbours for no reason. A cover
shows on the calendar's cards and bars and in the task's editor; the list's menu still sets it. The two looks below are
history.

**Photo (default):**

- List row: the task row's treatment (spec A3): the photo in a 112 px box at the row's right end, 3 px inset top and
  bottom, masked transparent → opaque at 85 %, under `--cover-dim`; the name **and the open count** keep the sidebar
  halo (`text-shadow` in `--sidebar`) so both read on any photo **[agent]**. Hover / keyboard focus fade the photo as on
  a task row (the `+` and `⋯` then show on `--accent`).
- Task rows: unchanged (own covers only).

**Thumbnail** (gone 2026-12-22, §4.5):

- A 36 × 20 capsule of the photo (`background-size: cover`, the cover's focus), at the row's right end before the
  trailing actions, corner `--radius-control` so a theme with square controls squares it (themes restyle every shape),
  under `--cover-dim`; a hairline inset so a near-white photo keeps an edge. List rows and task rows (own covers) alike.
- The name and the count never overlap it; the capsule stays visible on hover.

**Calendar:** unchanged — an inherited cover paints exactly like an own one (full-bleed photo, scrim, the list's edge,
done / upcoming / won't-do states).

**Amended 2026-12-11 [owner]:** the setting now covers the calendar too, so it is "Covers" in `⌘K` ("Covers: Photo" /
"Covers: Thumbnail") and "Show covers as" in a "Covers" group of Settings → Appearance (the stored field keeps its
`sidebar_covers` name). Under Thumbnail a covered all-day bar and timed card are plain ones (the list's surface, no
scrim) with the capsule scaled to 28 × 16: after the bar's title (sticky with it), in the card's top right corner on the
title's line; a card too short for its time line or too narrow (a cascaded column) shows none. Photo is unchanged.

All of this in every theme, light and dark; the theme tokens already cover the scrim, dim and halo.

### 4.7 Budget and performance

- The shell has ≈ 0.17 KB of headroom. Keep shell additions minimal: `shownCover` and the two row looks' CSS are in the
  shell (rows render at boot); the picker, the editor's controls and the settings row are already lazy chunks. If the
  measured shell exceeds 177 KB gz, the builder first tries a lever (moving list cover menu wiring or command bodies
  into an existing lazy chunk), then, if still over, raises the budget by an ADR (the established path, ADRs 0019,
  0024, 0026–0028, 0032, 0034, 0036, 0038), with the measured figure.
- Calendar cost is nil per card (the list is already read); the zoom path is untouched (spec §12.1 budgets).

## 5. Tests (Definition of Done)

- Go unit and integration as in §4.2; `buf breaking` passes.
- Web unit: `shownCover` (own photo, NONE, absent with and without a list cover); command `when` / titles for
  `task.removeCover` (NONE vs absent), `task.useListCover`, `list.*Cover`; `model/settings` round trip of
  `sidebar_covers`.
- Browser: `ListRow` with a cover in both looks (structure via `data-*` / roles, not pixels); `TaskRow` in Thumbnail; a
  task with an inherited cover shows none on its row.
- One e2e flow: set a list cover → a scheduled task of that list shows it on its card → "Remove cover" on the task →
  plain card → "Use list cover" → cover back.
- Update `tokens.test.ts` / theme expectations only if new tokens are added.

## 6. Left to the builder

- Exact names of the CSS hooks and the ancestor attribute.
- Whether `list.setCover` coalesces like `task.setCover` (no reposition for lists yet, so probably not needed).
- The migration's number at build time and the protocol version constants' tests.
- The order of work (proto → server → client resolution → commands → sidebar looks → setting).
