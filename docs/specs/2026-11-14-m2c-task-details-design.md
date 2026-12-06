# M2c — Task Details Design

- **Status:** implemented 2026-11-14 (approved by the owner the same day; as-built amendments are
  marked "as built" below and listed in the plan's As-built deviations); plan: [docs/plans/2026-11-14-m2c-task-details.md](../plans/2026-11-14-m2c-task-details.md).
- **Parent:** [foundation design](2026-11-11-foundation-design.md) §2.3 (tasks), §5.1–5.2 (task,
  tag, task_tag), §7.3 (task editor), §8 (commands), §13 (M2). Builds on
  [M2b](2026-11-13-m2b-lists-sidebar-design.md) (sidebar rows, drop targets, drag layer, list
  picker, `ui/Menu` on Floating UI, ADR 0005/0006) and [M1c](2026-11-13-m1c-commands-ui-design.md)
  (commands, runner, undo). Adds ADR 0007 (link rows) and ADR 0008 (undo coalescing) (§7).
- **Milestone split:** M2a design system (done) → M2b lists & sidebar (done) → **M2c task
  details** (this). M2 is complete after it.
- **Development is local-only.**

---

## 1. Intent

A task stops being a one-line row. Clicking it opens the **TaskEditor**: a compact popover next
to the row, or a full-screen modal, with the same content in both — title, list, priority,
tags, a markdown description and subtasks. Subtasks form a tree in the sidebar, tags become a
third way to group it. This is the editor the M3 calendar opens from its cards, so it is built
once, as a widget, independent of where it is opened from.

**Goals**

- One `TaskEditor` widget, two sizes: **compact** (popover anchored to the task, ~380 px wide,
  scrolls) and **full** (centred modal, max 720 px wide, unbounded description, the parent chain
  as a breadcrumb). Same content; `⤢` turns compact into full without losing anything. Below
  768 px the editor always opens full (as a full-screen sheet).
- Content: completion checkbox, title, list chip, priority chip, tags, markdown description,
  subtasks (direct children, with "Add subtask"), a `⋯` menu (the row's commands).
- **Subtasks** up to 10 levels, shown as a tree in the sidebar (collapsible per branch, per
  device), created in the editor, nested and un-nested by drag (same middle/edge rule as lists)
  and by the commands Indent / Outdent. Completing a parent completes its open descendants in
  the same undo step; reopening a subtask reopens its done ancestors; adding, indenting or
  dropping an open task into a done task reopens that task and its done ancestors in the same
  step, so no open task ever sits under a done one by this device's hand. (As built: done rows are
  not drop targets (§5.3) and Indent targets the previous *open* sibling, so from the UI the
  reopen happens when a subtask is added to a done task in the editor, or a done ancestor chain
  sits above an open target.)
- **Tags**: assigned in the editor (a field with autocomplete; Enter on a new name creates the
  tag), 8 pastel hues like lists, a third sidebar grouping **Tag** (a task appears under each of
  its tags, plus "No tags"; a drop into another tag group swaps the tag), tag rename / colour /
  delete from the group header's menu.
- **Description**: TipTap (WYSIWYG), stored as markdown, `/` commands, task-list checkboxes
  (`- [ ]` / `- [x]`, independent of subtasks), lazily loaded.
- New synced entities `tag` and `task_tag`; the account-deletion completeness test walks FKs.
- Component tests for widgets in a real browser (Vitest browser mode).

**Non-goals (later)**

- Dates, times, the schedule row of the editor, a date picker, Temporal → **M3** (the editor
  leaves a place for the schedule row; §9 records the Temporal check).
- `#tag` typed in a title, `⌘K`, `j k x 1 2 3 0`, `?`, a tree keyboard navigation → **M4**.
- Repeat, reminders, attachments, the Trash and Backlog views → **M5**.
- Reordering tags by hand (the field `sort_key` is stored, the groups are alphabetical, §5.4),
  nested tags, merging tags, a tag management screen.
- Drag-and-drop inside the editor's subtask section (the sidebar and the keyboard do it).
- A markdown preview in the sidebar row.

**Anti-goals** (a failure even if it works)

- An editor that makes the app shell heavier: TipTap must never enter the shell bundle.
- Typing in the description that floods the outbox or the undo stack (one keystroke = one
  mutation, or one undo step per pause).
- Two devices adding or removing the same tag at once producing a conflict, a duplicate link or
  an error the user sees.
- A description that changes when merely opened and saved (markdown round-trip loss).
- Opening the editor waiting on the network.

## 2. Approaches (decided)

Decided with the owner in brainstorming (2026-11-14):

| Question | Decision | Rejected |
|---|---|---|
| Dates in the editor | None in M2c; M3 adds the schedule row with the calendar | A simple date picker now (pulls Temporal and half the time model before the calendar) |
| Click on a task row | Opens the compact editor; double-click the full one; inline rename moves to the menu | Click keeps renaming, a separate "open" button (sidebar and M3 calendar would differ) |
| Subtasks | A tree in the sidebar | Only inside the editor, a "2/5" badge on the parent |
| Nesting by drag | Yes, like lists (middle = inside, edges = before/after) + Indent/Outdent | Drag only reorders; nesting only by commands |
| Multi-tag task in Tag grouping | Under each of its tags | Only under its first tag |
| Compact vs full | Same content, different size | Compact = quick fields only |
| Checkboxes in the description | Yes (`- [ ]`), independent of subtasks | No (subtasks are the checklist) |
| DOM component tests | Vitest browser mode for widgets | Pure modules + Playwright only (M2b's choice) |
| An open subtask under a done task | Adding / nesting into a done task reopens it and its done ancestors (same step) | Forbid adding / nesting into a done task |
| Removing a tag from a task | The `task_tag` row is hard-deleted (PURGE); ADR 0007 | Soft delete + "revive" on re-add (trash garbage, more rules); tags as an array on the task (concurrent adds lost, contradicts §5.2) |

Calls of mine (accepted with the above or marked "my call" where they appear): undo coalescing
in the runner for the description (§6.5, ADR 0008); the TipTap verification is the plan's first
task and a gate (§9.1); Priority and Tag modes show top-level tasks only (§5.4).

## 3. Server

### 3.1 Proto (additive only, `buf breaking` green)

```proto
enum EntityKind { …; ENTITY_KIND_TAG = 3; ENTITY_KIND_TASK_TAG = 4; }
message Tag     { string id = 1; string workspace_id = 2; string name = 3; string color = 4;
                  string sort_key = 5; Timestamp created_at = 6; Timestamp updated_at = 7;
                  Timestamp deleted_at = 8; string trash_batch_id = 9; }
message TaskTag { string id = 1; string workspace_id = 2; string task_id = 3; string tag_id = 4;
                  Timestamp created_at = 5; Timestamp updated_at = 6; }
```

New `oneof` arms `Tag tag` / `TaskTag task_tag` in the mutation patch and the change row, and
`repeated Tag tags` / `repeated TaskTag task_tags` in `Snapshot` (field numbers: the next free
ones). The engine matches arms to kinds by message name, so it needs no kind-specific code.

### 3.2 Migration `00008_tag.sql`

- `tag`: the standard columns (`id, workspace_id → workspace, created_at, updated_at,
  deleted_at, trash_batch_id`), `name text NOT NULL`, `color text NOT NULL DEFAULT ''`,
  `sort_key text NOT NULL` (the `C` collation like `list`/`task`, migration 00006). Indexes: live
  by workspace, by trash batch. No unique name constraint (§3.3).
- `task_tag`: `id uuid PK, workspace_id → workspace, task_id → task ON DELETE CASCADE, tag_id →
  tag ON DELETE CASCADE, created_at, updated_at`, `UNIQUE (task_id, tag_id)`, index on `tag_id`.
  **No `deleted_at` / `trash_batch_id`**: links are never trashed (ADR 0007). The `ON DELETE
  CASCADE` is a safety net only; every purge that reaches a link goes through the codec cascade
  (§3.4) so the change log records it.
- sqlc queries: tag get / insert / update / hard delete / by trash batch; task_tag get / insert
  / hard delete / by task / by tag / by tasks (bootstrap).

### 3.3 Planner (`planner/tag`, `planner/tasktag`; both added to `layering.Blocks`)

**Tag.** `name`: trimmed, 1–64 runes, no NUL, **no whitespace** (my call: tags read as
hashtags, which M4's `#tag` parsing needs) → else `CodeInvalid`. `color`: `""` or one of
`list.Hues` (shared, not copied). `sort_key`: `IsValidSortKey`. Names are **not** unique on the
server: two devices creating "work" offline produce two tags; the client avoids duplicates it can
see (§5.3) and the rare offline duplicate is accepted (a merge is a later feature). DELETE: soft,
needs a fresh batch (as tasks/lists). RESTORE: the batch (a tag batch holds one tag). PURGE: no
rule.

**TaskTag.** `id` must equal `LinkID(task_id, tag_id)` = UUIDv5 with the fixed namespace
`planner/tasktag.Namespace` (a constant UUID chosen once in the plan) over the 32 bytes
`task_id || tag_id` → else `CodeInvalid`. CREATE: task and tag exist (`CodeNotFound`), same
workspace (`CodeForbidden`), both live (`CodeDeleted`). UPDATE and DELETE → `CodeInvalid` (a
link is immutable and never trashed). PURGE: no rule.

### 3.4 Codecs (`sync/entity/tag.go`, `task_tag.go`) and the engine (ADR 0007)

The recipe of `server/internal/sync/AGENTS.md` ("Adding an entity kind"), plus three rules:

1. **Idempotent link create** (codec-only, no engine change). A `task_tag` CREATE whose id
   already exists **in the same workspace** is accepted: the usual CREATE rules still apply (task
   and tag live, else `DELETED`), `Validate` does not reject the existing id, and the codec's
   `Write` upserts (`INSERT … ON CONFLICT (id) DO UPDATE SET updated_at`), ignoring `existed`.
   The change carries op CREATE and the full row, which client rebase already treats as the base.
   (The "CREATE of an existing id is `INVALID`" rule stays for every other kind and for an id in
   another workspace.) Two devices adding the same tag converge with no reject.
2. **Cascade on PURGE.** The engine now calls `Cascade` for PURGE too and writes the returned
   rows with **the mutation's op** (so a purge cascade hard-deletes them and emits `PURGE`
   changes with a NULL row). Today `Cascade` is skipped for PURGE. The task codec's PURGE cascade
   returns the task's links; the tag codec's returns the tag's links. (Task PURGE keeps rejecting
   a task with children, `CodeHasChildren`.) Every other op keeps writing cascade rows as updates.
3. **Restore re-emits links.** `Restore` of a task batch, a list batch (its tasks) and a tag
   batch also returns the links of the restored tasks / tag, unchanged except `updated_at`, so a
   client that bootstrapped while they were trashed (bootstrap excludes trashed rows and therefore
   their links) learns them. Tag batches join the existing batch checks ("batch already used",
   the single-root rule) next to lists and tasks.

Mask rules: tag `name, color, sort_key`; task_tag `task_id, tag_id` (create only). Server-owned
fields as for the other kinds. A link's `workspace_id` comes from the mutation.

Trash semantics that follow: trashing a task, a list (and its tasks) or a tag leaves links
untouched; the client hides links whose task or tag is not live (§5.1); restoring brings the tags
back as they were. A PURGE of a task or tag (undo of a create today, `trash-purge` in M5) removes
its links in the same transaction with a change each.

### 3.5 Bootstrap and pull

Bootstrap adds live tags and the links of the snapshot's tasks (whatever their tag's state, so a
restored tag shows on its tasks). Known limit, as for subtasks today: a done task older than the
90-day window that another device reopens arrives without its links (and subtasks) until the
next bootstrap.

### 3.6 Tests

- Planner unit: tag name/colour/key table; link id derivation, create/update/delete rules.
- Codec + engine integration: idempotent link create (also two in one push); PURGE of a task and
  of a tag emits a PURGE change per link; restore of a task / tag batch re-emits links; link to a
  trashed task/tag → `DELETED`; foreign task/tag → `FORBIDDEN`; mask paths.
- **Convergence test:** generators gain tag create/rename/recolour/delete/restore/purge and link
  add/remove (deterministic ids, so concurrent adds of the same pair happen often); new
  invariants: every link's id is `LinkID(task, tag)`, no link to a missing task/tag; the effect
  oracle knows rule 1 (an acked create of an existing link) and rule 2 (purge cascades); coverage
  floors for every new op × kind.
- **Account deletion completeness:** besides the `workspace_id/user_id/owner_id` columns, walk
  the foreign keys (`pg_constraint`) transitively from every covered table and assert each
  referencing table is empty for the deleted account, so a future link table without
  `workspace_id` is covered (HANDOFF §5).

## 4. Sync engine (web, `lib/sync`)

- `mutate` accepts `TAG` and `TASK_TAG`; stores `tagStore` (all tags) and `taskTagStore`
  (indexes by task and by tag); IndexedDB kind names `tag`, `task_tag`. The stored kind set
  changes, so existing clients re-bootstrap once (existing rule, sync AGENTS.md lifecycle 2).
- Public reads: `tags`, `tagsOf(taskId)`, `taggedWith(tagId)` (as built; named `tasksTagged` before) (reactive index reads, including
  links to trashed rows; selectors filter).
- Rebase stays generic. A pending local PURGE of a task does not remove its links locally;
  selectors hide links whose task or tag is absent or trashed, and the server's cascade deltas
  remove them.

## 5. Model (`lib/model`, layer 3)

### 5.1 Builders and selectors

- `model/tag.ts`: `createTag({name, color, sortKey})`, `renameTag`, `setTagColor`, `trashTag`;
  `cleanTagName` (trim, drop NUL, reject whitespace; 1–64 runes); `findTagByName` (case-insensitive,
  live only); `liveTagsOf(engine, taskId)` (live tags of a task, alphabetical); hue round robin
  like lists.
- `model/task-tag.ts`: `linkId(taskId, tagId)` (the same UUIDv5 as the server, tested against a
  fixed vector shared with the Go test), `addTag(task, tag)` (CREATE), `removeTag(task, tag)`
  (PURGE).
- `model/task.ts` gains: `createTask` with `parentTaskId` (the list is the parent's),
  `setDescription(task, md)`, `moveTask(task, {listId, parentTaskId, sortKey})` (masks only what
  changes; moving to another list always clears `parent_task_id`), and the rule mirrors
  `canNest(engine, id, newParentId)` (not itself or a descendant, `depth(newParent) +
  subtreeHeight(task) ≤ 10`), `taskDepth`, `taskSubtreeHeight` over live tasks.
- `model/subtasks.ts` (pure over the engine): `completeTree(engine, task)` → the task's DONE
  mutation plus one for every open live descendant; `reopenChain(engine, task)` → the task's
  TODO mutation plus one for every done ancestor; `reopenAncestors(engine, parentId)` (the TODO
  mutations for a done parent and its done ancestors), which `task.create` with a parent,
  `task.move` into a parent and `task.indent` append to their own mutations (owner, 2026-11-14);
  `openChildren`, `doneChildren`. An open child of a done parent that arrives some other way (a
  concurrent edit, a restore) shows in the parent's editor and appears in the sidebar once the
  parent is reopened — accepted.
- **"Open" (as built, ruling R10-1):** a task is *open* where rows are shown, counted or
  targeted (sidebar rows, drop and move indexes, the indent target, the editor's subtask list and
  its "1/3" count) when `status === TODO` (`isOpenTask`; backlog tasks have no row). Completion
  sweeps (`completeTree`) and the reopen guard use `status !== DONE`, so backlog subtasks complete
  with their parent.
- Sibling sets for sort keys (ADR 0006) gain "the live children of one task"; `keyForDrop` is
  unchanged.

### 5.2 Sidebar rows (`model/sidebar.ts`)

```ts
type GroupBy = "list" | "priority" | "tag";
type Row =
  | …M2b rows…
  | { kind: "group"; key; group: { by: "priority"; priority } | { by: "tag"; tagId: string | null /* null = No tags */ }; collapsed; openCount }
  | { kind: "task"; key; id; depth; parent; done; lingering; hasChildren: boolean; collapsed: boolean };
```

- **List mode:** after each open top-level task, unless the task is collapsed, its open live
  children depth-first (by `sort_key`), each one level deeper; `hasChildren` is true when the task has children shown under it
  (open, or lingering), whether or not it is collapsed, and false in the flat modes (as built). Done subtasks are not shown in the sidebar (they are in the editor's subtask
  section, which shows "1/3"). Done top-level tasks in "Completed" show without children. A
  subtask completed here lingers in place like a top-level task (M2a §3.6); completing a parent
  lingers the parent with its subtree, then the whole branch leaves together (my call).
- **Priority mode** (unchanged) and **Tag mode** show open **top-level** tasks only, flat (my
  call, consistent with M2b; a later "show subtasks" option is a seam).
- **Tag mode:** one group per live tag, **alphabetical** (locale compare, then id), then "No
  tags"; each followed (unless collapsed) by the open top-level tasks carrying that tag (any live
  list), ordered by the List-mode tree order then `sort_key`. A task with two tags appears twice;
  row keys are `group key + task id`, so keys stay unique and focus/drop work per row.
- Collapse keys: list ids, `p0`–`p3`, `t:<tagId>`, `t:none`, and **task ids** (a collapsed
  branch). Persisted with the rest of `tp.sidebar`; task and tag ids are not pruned at read (the
  data may not be loaded yet) but the set keeps at most 500 entries (oldest dropped).
- Budget (§10.2) extends M2b's with 2 000 subtasks and 50 tags.

### 5.3 Drop targets (`model/drop.ts`)

- **Task in List mode** gets the list rule: over a task row's top quarter → before it, bottom
  quarter → after it (same parent, same list), middle half → **inside** it (end of its open
  children). Over a list header → end of that list's top level. Not allowed (`blocked`): inside
  a descendant, deeper than 10 (`canNest`). No target at all (`none`, as built): the task's own
  row (inside itself included), done or lingering rows, the done-toggle. A collapsed
  task counts as a leaf for "after". Target: `{ kind: "task-move"; listId; parentTaskId: string |
  null; index }` (index among the new parent's open live children / the list's open top-level
  tasks).
- **Task in Priority mode:** unchanged.
- **Task in Tag mode:** the group under the pointer → `{ kind: "task-retag"; from: tagId | null;
  to: tagId | null }` (`from` = the source row's group); the own group → `none`. A drop onto
  "No tags" (`to: null`) removes **all** the task's tags, so the row lands where it was dropped
  (my call).

## 6. Web UI

### 6.1 Commands

| Id | Args | Kind | Notes |
|---|---|---|---|
| `task.open` | `{ id; mode?: "compact" \| "full" }` | effect | Opens the editor on the task (`ui.openEditor`); `full` forced below 768 px. Re-targets an open editor. |
| `task.expandEditor` | `void` | effect | "Expand" (`⤢`, `mod+Enter` inside the editor): compact → full. Available while a compact editor is open. |
| `task.closeEditor` | `void` | effect | `Esc` / `×`; the description is flushed first (§6.5, "Flush"). |
| `task.create` | `{ title; listId?; parentId? }` | data | Changed: with `parentId`, appends to the parent's children (its list). |
| `task.setDescription` | `{ id; md; session: string }` | data | Coalesced per editor session (§6.5). Unavailable when unchanged or > 100 KB. |
| `task.toggleDone` | `{ id }` | data | Changed: completing → `completeTree`; reopening → `reopenChain`; one step. |
| `task.move` | `{ id; listId; parentId: string \| null; index }` | data | Changed: `parentId`; unavailable when `canNest` fails. Rebalance per ADR 0006 over the new sibling set. |
| `task.indent` / `task.outdent` | `{ id }` | data | "Make subtask" = into the previous open sibling (end of its children); "Move out" = right after its parent, one level up. Unavailable at the edges / depth limit. Shortcuts `Tab` / `⇧Tab` only inside the editor's subtask section (M4 adds global ones). |
| `task.pickList` | `{ id }` | effect | Changed: a subtask moved to another list becomes top-level there. |
| `task.startRename` | `{ id }` | effect | Unchanged; now the only way to rename inline in a row (menu). |
| `task.addTag` | `{ id; tagId } \| { id; name }` | data | With `name`: reuses a live tag of that name (case-insensitive) or creates one (hue round robin) + the link — one step. Unavailable when already tagged or the name is invalid. |
| `task.removeTag` | `{ id; tagId }` | data | PURGE of the link. |
| `task.retag` | `{ id; from: string \| null; to: string \| null }` | data | Tag-mode drop: remove `from`, add `to` (skipping what is already so); `to: null` removes every tag. |
| `tag.startRename` / `tag.rename` | `{ id }` / `{ id; name }` | effect / data | Inline rename in the group header. Unavailable for a name another live tag has. |
| `tag.setColor` | `{ id; color: Hue }` | data | |
| `tag.delete` | `{ id }` | effect | Confirm ("Delete tag "work"? It is removed from N tasks.") → `ctx.run("tag.trash")`; undo notice. No confirm when the tag is on 0 live tasks, as `list.delete` (as built, R10-2). |
| `tag.trash` | `{ id }` | data, internal | One DELETE. |
| `sidebar.groupBy` | `{ by: GroupBy }` | effect | Gains `"tag"` ("Group by tag"); the switch gets a third segment. |

`UiPorts` gains `openEditor(o: { id; mode })`, `closeEditor()`, `editor(): { id; mode } | null`.
`FocusTarget` gains `{ kind: "tagName"; id }`.

Every editor control runs a command: title → `task.rename`, checkbox → `task.toggleDone`, list
chip → `task.pickList`, priority chip → a `CommandMenu` of `task.setPriority`, tags →
`task.addTag` / `task.removeTag`, `⋯` → the task row's `CommandMenu`.

Rejects that need no notice: a `task_tag` PURGE rejected `NOT_FOUND` (another device removed it
first) — the wanted state holds; the app's reject handler skips it.

### 6.2 Opening, closing, focus

- **Row:** a click on the title button runs `task.open {id}` (compact); a `dblclick` on the row
  runs `task.open {id, mode: "full"}` (the first click already opened compact; the second expands
  it). `Enter` / `Space` on the focused title button = click. The drag layer is unchanged: a
  press that becomes a drag never clicks.
- **Compact:** a non-modal popover (`ui/Popover`, Floating UI `flip`/`shift`/`autoUpdate`,
  placed beside the row, preferring the side away from the sidebar). Focus moves to the title.
  Outside press (not on a task row, which re-targets instead), `Esc` or `×` close it, and focus
  returns to the row's title button if it is still mounted. If the anchor row unmounts (windowed
  scrolling, a collapse), the popover stays at the anchor's last rect until closed.
  As built: a compact open for a task without a laid-out row (another grouping, a collapsed
  parent, a windowed-out or hidden row, `⌘K`) opens full instead; the host corrects the mode
  through the editor port.
- **Full:** a modal `ui/Dialog` variant (focus trap, scroll lock), centred, max 720 px; below
  768 px a full-screen sheet. Breadcrumb of live ancestors (each opens that task).
- **Navigating subtasks:** clicking a subtask in the section re-targets the same editor to it
  (compact keeps its anchor); the breadcrumb returns.
- **The open task disappears** (trashed here or by a delta): the editor closes with no notice.
- `Esc` belongs to the innermost layer: an open menu or autocomplete first, then the title input
  (cancel), then the editor.

### 6.3 Layout (both sizes)

```
┌──────────────────────────────────────┐
│ Work › Launch                    ⤢ × │  ← breadcrumb: full only (ancestors)
│ ☐ Buy a gift for mum                 │  ← checkbox + title (multi-line input)
│ [● Inbox ▾] [⚑ High ▾] [#home ×] [+] │  ← list, priority, tags (+ opens the tag field)
│ ┌──────────────────────────────────┐ │
│ │ Description… (type / for blocks) │ │  ← TipTap; compact: max ~240 px, scrolls
│ └──────────────────────────────────┘ │
│ Subtasks 1/3                         │
│   ☐ Pick one                         │  ← open first (sort_key), then done
│   ☑ Ask her size                     │
│   + Add subtask                      │  ← Enter creates and keeps focus
│ (schedule row: reserved for M3)      │
└──────────────────────────────────────┘
```

Loam tokens, `--popover` surface, `--shadow-lg`, pill chips; the `⋯` menu sits next to `⤢`.

### 6.4 Tags in the editor

The tag chips (`--pop-<hue>-surface`, `×` = `task.removeTag`) and a `+` that opens an inline
combobox: typing filters live tags not on the task (substring, case-insensitive), `↑↓` + `Enter`
picks, `Enter` on a name with no match offers "Create tag "x"" → `task.addTag {name}`; spaces
are rejected inline. `Backspace` in the empty field removes the last chip.

### 6.5 Description (TipTap) and saving

- **Chunk:** `widgets/editor/` holds `MarkdownEditor.svelte` and everything TipTap; the
  `TaskEditor` imports it with a dynamic `import()`. The app preloads the chunk when idle after
  start (`requestIdleCallback`), so opening the editor never waits on the network in practice;
  until it is loaded the description shows its markdown as read-only text.
- **Extensions:** StarterKit (paragraph, H1–H3, bold, italic, strike, inline code, code block,
  bullet / ordered list, blockquote, horizontal rule, hard break, history), Link (autolink, no
  opening on click while editing), TaskList/TaskItem (nested), Placeholder, `@tiptap/markdown`
  (GFM) for markdown in/out, a `/` menu (`@tiptap/suggestion`) listing the block types. Pasted
  HTML is reduced to these nodes; images are not accepted (attachments are M5).
- **Saving:** the editor serialises to markdown and runs `task.setDescription` after a 1 s pause
  in typing, on blur, on close and on `pagehide` / `visibilitychange` to hidden; nothing when the
  markdown is unchanged. Each run is a normal data command, so the outbox and other devices get
  the text within a second of a pause.
- **Flush** (never inside a running command; the runner forbids nesting, ADR 0005): the
  `TaskEditor` exports `flush()`, which runs `task.setDescription` through `commands.run` when the
  text changed. Paths: the editor's own `Esc` / `×` call `flush()` and then run
  `task.closeEditor`; every other change of the editor's target or visibility (`task.open`
  re-targeting, outside press, the task disappearing, `task.closeEditor` from elsewhere) goes
  through `app`'s `ui.openEditor` / `ui.closeEditor`, which apply the change in a microtask after
  the command returned, calling the mounted editor's `flush()` first. On `pagehide` /
  `visibilitychange` to hidden the editor's `flush()` runs as an engine hide hook
  (`engine.onHide`, ADR 0010): the engine calls its hooks synchronously before its own flush to
  IndexedDB, so the mutation is in that flush; an engine unit test asserts it. (A `window`
  capture listener does not run first: at a window target Chromium keeps registration order.)
- **One undo step per session (ADR 0008):** `CommandResult` `data` gains `coalesce?: string`.
  When a data result carries the same `coalesce` key as the top undo entry and no other step was
  pushed in between, the runner sends the new mutations but keeps the entry's original inverse
  (and makes the entry's redo the latest forward mutations) instead of pushing a new step. The
  session key is `desc:<taskId>:<editor session id>`; a new session starts each time the editor
  opens on a task. So `⌘Z` after editing a description restores the text as it was when the
  editor opened.
- **`⌘Z` inside the description** is TipTap's own history (the field does not carry
  `data-app-undo`); outside it the app's undo.
- **External changes:** when the stored description changes (undo, another device) and the
  field is not focused, the editor reloads it; while focused, the local text wins and is saved
  on the next trigger (field-level LWW, foundation §6.4).
- **Round-trip guard:** the stored markdown is only rewritten after a user edit, never because
  serialising the loaded document differs from the stored text.
- Limit: the server's 100 KB; beyond it the editor shows "Description is too long" and does not
  save.
- **Amendment (2026-11-17): GFM tables** (owner: "Add tables to the markdown description").
  The description reads and writes GFM pipe tables (other clients read the same text). Decisions:
  - *Format:* canonical compact GFM — `| a | b |`, a delimiter of `---` / `:---` / `:---:` /
    `---:` per column (alignment is kept; no UI sets it), every row as wide as the widest, no
    padding to column widths (one cell's change is one line of the stored text). Cells are inline
    only (exactly one paragraph per cell); a line break in a cell is written `<br>` (reads back as a
    hard break); a bare `|` is escaped `\|`. The first row is always the header row (deleting it
    promotes the next row). Merged cells do not exist (pasted `colspan` / `rowspan` read as 1).
    Foreign tables (no outer pipes, ragged rows) normalise on the first save.
  - *Lazy chunk:* `@tiptap/extension-table` + `prosemirror-tables` (~15.6 KB gz) do not fit the
    145 KB editor chunk, so `widgets/editor/tables.ts` is a chunk of its own (`assets/tables-[hash].js`,
    budget 16 KB), loaded by the editor chunk: before markdown that may contain a table is parsed
    (a cheap delimiter-row scan), or when "/table" is picked in an editor created without it (the
    editor is rebuilt with it; the document, caret and focus are kept, TipTap's own undo history
    starts over). The app preloads it when idle after the editor chunk. A table is never parsed
    without the chunk (it would be dropped and lost on the next save): until it is loaded the field
    shows the stored text read-only. Opening a description without a table never waits for it.
  - *Editing:* "/table" inserts a 3 × 3 table with a header row, the caret in the first header
    cell; Tab / Shift+Tab move between cells (Tab in the last cell adds a row); Enter moves one row
    down (a new row after the last); inside a table the `/` menu lists Add row above / below, Add
    column left / right, Delete row, Delete column, Delete table instead of the block types. Like
    the other `/` items these are TipTap editor commands, not registry commands: the description's
    in-field editing is TipTap's (this section), its persistence is `task.setDescription`.
  - *Budget:* the editor chunk stays ≤ 145 KB (144.7 KB) by listing StarterKit's extensions
    without the kit (the as-built lever: the kit bundles Underline and TrailingNode, both off) and
    by a bundler group that keeps TipTap / ProseMirror in the editor chunk instead of a common chunk
    shared with the table chunk; the chunk is now two files (a tiny facade + the group), preloaded
    together.
- **Amendment (2026-11-18): table controls and leaving a table** (owner: could not find how to add
  or remove columns — the `/` items inside a table were the only way; and the caret could not leave
  a table at the end of the description: ↓ did nothing visible, Enter kept adding empty rows).
  - *Toolbar:* while the caret is in a table and the field has the focus, a small floating toolbar
    above the table (above the caret's cell once the table's top is scrolled out of the field; below
    where the viewport has no room): Row — add above, add below, delete; Column — add left, add right,
    delete; Delete table. Icon buttons (Feather arrows, minus, trash) with tooltips and accessible
    names; a press keeps the caret in the cell; each action is one step of the field's own undo
    history (TipTap commands, like the `/` items, which stay). Delete row / column are disabled where
    they would remove the last row / column (Delete table is next to them). Keyboard: `Alt+F10` in a
    table enters the toolbar (←/→, Home/End; Enter acts and returns to the cell; `Esc` returns
    without closing the task editor).
  - *Edge strips:* a "+" strip at the table's right edge adds a column at the end, one at its bottom
    edge a row at the end (the caret goes into the new column's header cell / the new row's first
    cell); shown on hover, and on a touch screen while the caret is in the table (44 px).
  - *Leaving:* ↓ in the last row (or → at the very end of the last cell) goes into the block after
    the table, or a new empty paragraph when the table ends the document (list item, quote); ↑ / ← at
    the start of the first row likewise before it. Enter in an empty last body row removes the row
    and leaves the table into the paragraph below (as Enter in an empty list item leaves the list);
    Tab in the last cell still adds a row. "/table" at the end of the document leaves an empty
    paragraph after the table. Empty paragraphs at the document's ends are not written (no stray
    blank lines in the stored text). The gap cursor is drawn in the field's ink (it was black,
    invisible in the dark theme).
  - *Budget:* all of it is in the lazy table chunk (its budget 16 → 18.5 KB: 18.1 KB with the
    controls; it loads only with a table); its styles are in the editor's extracted CSS. The editor
    chunk grows by ~13 B (the trim in `getMarkdown`), the app shell not at all.
- **Amendment (2026-11-19): row and column grips replace the toolbar** (owner: the toolbar is not
  intuitive — "Row ↑ ↓ − / Column ← → −" has to be decoded, and it hangs over the line above the table
  whenever the caret is in it). Supersedes the *Toolbar* bullet of the 2026-11-18 amendment; the edge
  strips, the `/` items and leaving a table stay.
  - *Grips:* two small handles for one cell at a time — the cell under the pointer (fine pointer), else
    the caret's cell while the field has the focus (the only source on a touch screen): a horizontal
    "⋯" pill on the table's top border centred over the cell's column, and a vertical "⋮" pill on the
    table's left border centred on its row. Fixed over the field (they may cover the line above the
    table, as the edge of a menu does); held inside what of the table is visible (a wide table scrolled
    sideways, the compact description scrolled past the table's top); hidden when that cell is out of
    view, when the field is read-only, and when neither the pointer nor the focus is on the table.
  - *Menu:* a press on a grip selects the whole row / column (the cell-selection tint shows what will
    change) and opens a small menu under it — Row: Add row above, Add row below, Delete row, then
    Delete table; Column: Add column left, Add column right, Delete column, then Delete table (the
    corner handle of the first sketch is dropped: Delete table in both menus is one press away and
    needs no third handle). The labels are the `/` items'. ↑ / ↓ move, Enter acts, `Esc` closes it and
    returns to the field with the row / column still selected, without closing the task editor; a
    press outside closes it. Each action is one step of the field's undo history. An added row /
    column takes the caret (the new row's cell in the same column, the new column's cell in the same
    row); a row added above the header row becomes the header row (GFM has one). Deleting the only row
    / column deletes the table (as the `/` items do); deleting the header row promotes the next.
  - *Keyboard:* `⌫` / `Delete` on a row / column selected by its grip deletes it (any other cell
    selection keeps clearing the cells' text). `Alt+F10` goes with the toolbar; inside a table the `/`
    menu is the keyboard's way to every action.
  - *Budget:* in the lazy table chunk (it loads only with a table): 18.1 → 18.8 KB with the grips, the
    menu and one `editTable` path for the grips, the `/` items and the edge strips; its budget 18.5 →
    19 KB. The editor chunk and the app shell do not change.

### 6.6 Sidebar changes

- `TaskRow`: the title button opens the editor (click) instead of renaming; a chevron before the
  checkbox on rows with children (`sidebar.toggleCollapsed {key: taskId}`); indent by depth like
  lists; a tag-mode row is the same row.
- The group header in Tag mode: tag dot, name (inline rename), open count, chevron, menu
  (as built: Rename, Delete, then a "Colour" group of 8 radios; `ui/Menu` has no submenus and a
  group header owns the items after it); "No tags" has no menu.
- `ui/Segmented` takes three options (List / Priority / Tag).

## 7. ADRs

- **ADR 0007 — link rows are hard-deleted.** Records §3.3–§3.4: `task_tag` has no trash fields;
  removing a tag is a PURGE; a CREATE of an existing link in the same workspace is an
  idempotent ack; the engine runs `Cascade` for PURGE and writes those rows with the mutation's
  op; restore re-emits links. Amends invariant 11 in root `AGENTS.md` ("…; link rows such as
  `task_tag` are hard-deleted when unlinked, ADR 0007") and foundation §5.2.
- **ADR 0008 — undo coalescing.** Records §6.5's `coalesce` key on data results (amends ADR
  0004): only consecutive results with the same key merge; any other step in between ends the
  merge; inverse = the first result's.

## 8. Layering

- Server: `planner/tag`, `planner/tasktag` (layer 3) and the codecs in `sync/entity` (existing
  package). `layering.Blocks` gains the two planner packages.
- Web: `model/tag.ts`, `model/task-tag.ts`, `model/subtasks.ts`; `ui/Popover.svelte`;
  `widgets/TaskEditor.svelte`, `widgets/TagField.svelte`, `widgets/SubtaskList.svelte`,
  `widgets/editor/` (TipTap, only imported dynamically — a lint/layers rule forbids a static
  import of `widgets/editor/` and of `@tiptap/*` from anywhere else); `app/TaskEditorHost.svelte`
  (like `ListPickerHost`); `commands/defs/tag.ts`. `@floating-ui/dom` stays `ui`-only.
- Every touched `AGENTS.md` (proto, planner, sync, sync/entity, web sync, model, ui, widgets,
  commands, features/sidebar, app) is updated in the same commit as its change.

## 9. Verifications (HANDOFF §4)

### 9.1 TipTap — the plan's first task, a gate

A spike on the branch, kept as the round-trip test: `@tiptap/core` + `@tiptap/pm` +
`@tiptap/starter-kit` + `@tiptap/extension-list` + `@tiptap/markdown` (pinned exact versions)
mounted from Svelte 5 without a wrapper. Pass criteria:

1. A corpus (headings, emphasis, inline code, fenced code with a language, nested bullet /
   ordered lists, task lists nested two levels and mixed with plain bullets, blockquote, links,
   rule, hard breaks, escaped `*_#[]`, a 50 KB document) parses and serialises back to the same
   markdown, or to a normalised form that is a fixed point after one round (stated per case).
2. The lazily loaded chunk is ≤ 145 KB gzip (the number becomes a `size-limit` entry; raised from 130 KB by the owner on 2026-11-14 after the gate measured 138.9 KB).
3. Opening the editor on a 10 KB description mounts in ≤ 50 ms (M1-class laptop).

If any fails: stop, report, and propose an alternative (e.g. another serializer) to the owner;
no workaround is built.

### 9.2 Temporal — not used in M2c

Checked 2026-11-14: Temporal ships in Chrome/Edge 144 (Jan 2026) and Firefox 139 (May 2025); it
reached TC39 stage 4 in March 2026; **Safari has no stable release with it** (Technology Preview
only). So M3 needs the `temporal-polyfill` loaded only when `globalThis.Temporal` is missing
(foundation §7.1 already plans this); M3 re-checks Safari and measures the polyfill's size. HANDOFF
moves the item to M3.

### 9.3 DOM component tests — introduced

Vitest browser mode (`@vitest/browser` with the Playwright provider, Chromium already installed)
and `vitest-browser-svelte`, as a separate Vitest project for `*.browser.test.ts` under
`src/lib/{ui,widgets}`, run by `pnpm test:browser` inside `make check-web`. Pure logic stays in
the Node project.

## 10. Testing and budgets

### 10.1 Tests

- **Go:** §3.6.
- **Vitest (node):** tag/link builders and `linkId` (shared vector); `canNest`, depth/height;
  `completeTree` / `reopenChain` / `reopenAncestors` (create, move, indent into a done task);
  `sidebarRows` (subtask tree, collapse of a branch, done
  subtasks hidden, Tag mode with multi-tag tasks, "No tags", alphabetical groups, trashed tag or
  link to a trashed task hidden, unique row keys); drop targets (task inside / before / after,
  blocked at depth 10 and into a descendant, tag retag); commands (`task.indent/outdent` edges,
  `toggleDone` tree in one undo step, `addTag` by name reusing a live tag, `retag`, `tag.delete`
  undo, `task.move` with a parent and rebalance); runner coalescing (merge, break by another step,
  undo restores the session's first state, redo).
- **Vitest (browser):** the TipTap round-trip corpus (§9.1); `TaskEditor` (compact → full keeps
  unsaved description text, `Esc` order, subtask section Enter/Tab/⇧Tab, the description save
  triggers); `TagField` (filter, create, Backspace, Esc); `ListPicker` keep-active-by-id (the M2b
  gap); `ui/Popover` (outside press, focus return, anchor unmount).
- **Playwright (real server):** click opens compact, double-click full, `⤢`, `Esc`; edit title,
  priority, list from the editor; add/remove tags, create a tag by name, group by tag, drag
  between tag groups and undo; write a description with a checklist, reload, unchanged; undo the
  description session in one step; create subtasks from the editor, nest by drag (inside) and by
  Indent, un-nest by Outdent, collapse a branch, reload; complete a parent completes its
  subtasks, undo; two browser contexts add the same tag to a task at once → one tag, no error;
  phone viewport opens full.

### 10.2 Budgets (foundation §12.1)

- Shell JS ≤ 150 KB gz with TipTap excluded (a `size-limit` entry fails if any `@tiptap` module
  lands in the entry chunk); editor chunk ≤ 145 KB gz (§9.1).
- `sidebarRows`: M2b's budgets (cold ≤ 25 ms p95, one change ≤ 4 ms p95) hold with 10 000 tasks
  incl. 2 000 subtasks and 50 tags, in each of the three modes, for the pure build and for the
  first reactive build (`createSidebarRows`), measured on the production runtime (ADR 0009).
- Opening the compact editor (chunk loaded): click → paint ≤ 16 ms p95 for a task without a
  description; ≤ 50 ms with a 10 KB description (TipTap mount).
  As built (`e2e-auth/editor-budget.spec.ts`): both are measured from the click to the editable
  description (TipTap mounted) laid out, without the vsync wait; the popover's box at the first
  frame is asserted separately. They hold because `app/editor-chunk.ts` memoises the loaded
  chunk (a fresh `import()` of a loaded module resolves about a frame late).
- Typing in the description: no main-thread task > 16 ms per keystroke on a 10 KB document;
  ≤ 1 mutation per pause (outbox count asserted in the e2e).

## 11. Carried items and where they land

| Item | M2c |
|---|---|
| Verify Temporal + TipTap | TipTap: gate task (§9.1); Temporal: checked, moves to M3 (§9.2) |
| `tag` / `task_tag`, account-deletion FK walk | done here (§3) |
| DOM component tests | introduced (§9.3), incl. the `ListPicker` gap |
| Keyboard reorder ("Move up/down") | stays M4 |
| Server rejects the Inbox as a list parent | stays before the native clients (not M2c) |

## 12. Definition of done

- Everything in §3–§8 implemented; tests and budgets of §10 green; `make check` green (now with
  `pnpm test:browser`).
- ADRs 0007 and 0008 written; root `AGENTS.md` invariant 11 and status updated; foundation §5.2
  and §8.2 point to them.
- Every touched `AGENTS.md` updated; HANDOFF updated (M2 done, Temporal → M3, next: M3 spec).
