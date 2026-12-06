# Hide completed tasks — design

- **Status:** draft 2026-11-18 (owner polish round 2), small change.
- **Context:** [ADR 0011](../adr/0011-preferences-and-view-state.md) (synced preferences, `undo: false`, the
  Title case addendum); the "Hide scheduled tasks" filter (`sidebar.toggleScheduled`, `model/sidebar-view`).

## Intent

Not everyone wants to see finished work. For some users the "Completed (N)" block under every list is
visual noise (an aesthetic choice, not a workflow one). The owner wants one toggle that removes the
completed tasks from the sidebar lists entirely, and brings them back on a second click.

## Goals

- One toggle, "Hide completed tasks" / "Show completed tasks", in the sidebar's `⋯` panel menu (next to
  "Hide scheduled tasks") and in `⌘K`.
- On: no list in the lists panel shows its "Completed (N)" row or the completed tasks under it.
- The choice follows the user to every device (synced, like Title case).

## Non-goals

- Search (`⌘F`, `⌘K`) keeps finding completed tasks: search is how you get to old work.
- The calendar keeps showing completed cards (outside this request).
- No switch on the settings screen (not asked for; a one-line addition to `TasksSection` later if wanted).

## Anti-goals

- A just-completed task must not vanish under the cursor: it keeps its place for the usual linger, then
  goes (exactly as today, when it moves into "Completed").
- Toggling must not be an undo step (`⌘Z` keeps undoing the last task change).

## Approaches considered

Placement:

- **A. `⋯` menu item + `⌘K` (chosen by the owner).** Sits beside the other sidebar filter; one click
  behind the menu, fine for a set-once preference.
- B. An eye icon in the sidebar header: always visible, but crowds a header with four controls already
  and splits the two filters apart.
- C. A switch on the settings screen only: slow to flip.

Storage:

- **Synced `user_settings` preference (chosen by the owner)**, like Title case: follows the user across
  devices; costs a proto field, a migration and the server's mask path.
- Per-device view state (`tp.sidebar`, like "Hide scheduled"): smaller, but would have to be set on every
  device.

## Design

- **Wire / server.** `UserSettings.hide_completed` (`bool`, **field 13**, default false; 9-11 belong to
  M5c's reminders branch, 12 is `title_case`). Migration **`00015_user_settings_hide_completed.sql`**
  (`00012` is M5c's, `00013` Title case, `00014` the task-cover branch's):
  `ALTER TABLE user_settings ADD COLUMN hide_completed boolean NOT NULL DEFAULT false`. The server
  accepts the mask path `hide_completed` the same way as `title_case` (planner `settings`, sqlc query,
  `sync/entity/user_settings.go`). Additive only; `buf breaking` passes.
- **Model.** `Preferences.hideCompleted` in `model/settings` with a `setHideCompleted(row, on)` builder
  (mask `hide_completed`), mirroring `setTitleCase`.
- **Command.** `sidebar.toggleCompleted` (no arguments): title "Hide completed tasks" when off, "Show
  completed tasks" when on; keywords such as "done", "finished", "completed"; `when` = the lists panel is
  shown and the settings row has arrived; `run` returns the one UPDATE as
  `{kind: "data", mutations, undo: false}` (ADR 0011). Registered next to `sidebar.toggleScheduled`, so it
  appears in `PANEL_MENU` and in the palette.
- **Sidebar.** A `hideCompleted` option in `SidebarRowsOptions`; in List mode, when it is set, the
  `done-toggle` row and its done rows are not emitted (`assembleRows`). Priority and Tag modes have no
  "Completed" group, so nothing changes there; lingering rows behave as today in every mode. The
  reactive `createSidebarRows` reads the flag without re-deriving list sections (the done rows are
  already computed apart from the open ones).
- **Docs.** ADR 0011 addendum (the new field, like Title case's); `proto/AGENTS.md`, the touched
  `AGENTS.md` files.

## Tests

- Model: `settings.test.ts` (the builder and the default), `sidebar.test.ts` (no "Completed" row with the
  flag; lingering task still shown).
- Commands: `defs.test.ts` (titles by state, `when`, the mutation, no undo step).
- Server: entity unit test and the user_settings integration tests extended like `title_case`'s.
- e2e: toggle from the `⋯` menu hides "Completed (N)", survives a reload (synced), toggles back.

## Left to the builder

Exact keywords, the e2e file name, the order of the item inside `PANEL_MENU` (after "Hide scheduled
tasks").
