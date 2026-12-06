# ADR 0023 — Multi-selection: a set of items with a primary, and set forms on the task commands

- **Status:** proposed 2026-11-18 (the owner brainstormed the feature and chose its four ways to select and
  the green set outline; the agent's decisions, marked D1–D18 in the spec, await the owner's review). Amends
  decisions 3, 4 and 5 of [ADR 0015](0015-selection-and-key-bindings.md).
- **Context:** [multi-selection spec](../specs/2026-11-18-multi-select-design.md) §3–§5;
  [M4c spec](../specs/2026-11-16-m4c-selection-design.md) §4.6 (the seam, A2);
  [ADR 0004](0004-command-results.md) (runner-computed inverses), [ADR 0005](0005-effects-run-data-commands.md)
  (no nested steps), [ADR 0008](0008-undo-coalescing.md) (coalescing), [ADR 0015](0015-selection-and-key-bindings.md)
  (the selection, key bindings with arguments), [ADR 0017](0017-repeating-tasks-and-occurrences.md) (occurrences,
  detach, `select`); root `AGENTS.md` invariants 2–4.
- **Amended** 2026-11-19 (the owner's request, approved on localhost): `⌥` + drag on empty calendar space is the
  rubber band too, as `Shift`, and a `⌥` press on empty space keeps the set. `⌥` still copies only from a card,
  a bar or a sidebar row (ADR 0025); on empty space it drew a task before, as a plain drag does.
- **Amended** 2026-11-22 (the owner's request, the spec's follow-up of §8): a calendar card or bar has the task
  menu a sidebar row has (right-click, `Shift+F10`, the menu key; a lazy chunk). Its right-click selects as a sidebar
  row's does: an item outside the set alone, a member keeps the set (and shows the set's menu). The press still
  selects nothing, so a browser whose right press focuses nothing (Safari) behaves the same.

## Context

The selection of M4c holds one task at a time. ADR 0015 decision 5 left a seam for more: the port is the
only reader, and widening it to a set is a later step. The owner asks for that step: select several tasks
at once in the calendar and in the sidebar, with the mouse and with Shift / ⌘, and act on all of them in
one go — "move everything to the next day", "delete all of these", complete, reprioritise, move to a list.

Three facts shape the answer. One key maps to one command (the registry throws on duplicates), so `x`
cannot run a different command for a set. Commands cannot run commands inside a step (ADR 0005), so a set
cannot be N runs folded into one undo entry. And every single-task reader (the keys, the palette variants,
the editor's adopt, the calendar's outline, `j` / `k`) reads `selection()` today and must keep working.

## Decision

1. **A set with a primary.** `Selection` becomes `SelectionItem & {items, anchor?}`: `items` holds every
   selected item (length ≥ 1, the primary included); the existing fields `{id, surface, key?, occurrence?}`
   name the **primary** (the last item clicked, focused or stepped to), so every single-task reader reads
   it unchanged. `anchor` is the sidebar row key a Shift range starts from (the last plain or ⌘-clicked
   sidebar row). It stays app UI state: never persisted, synced, a mutation or an undo step.
2. **Identity is `id` + `occurrence`.** `surface` and `key` say where an item was picked: a sidebar row and
   a calendar card of one non-repeating task are one item, a Tag mode task's rows are one item, two
   occurrences of a series are two items, and a series row (no occurrence) is a third.
3. **How it changes** (spec §4.2, the full table), in `app/selection.svelte.ts` (the date labels in `features/calendar`):

   | Event | Effect |
   |---|---|
   | Plain press / focus on a task item | A single selection — except a plain press on a member of a set: the set is kept until the `click`; no drag → collapse to it (the editor opens); a drag swallows the click and keeps the set |
   | ⌘ (Ctrl off Apple) + press on a task item | Toggle in the selection the person sees (below); an added item becomes the primary; removing the last clears. Ctrl + press on Apple changes nothing (the context menu) |
   | ⌘ / Shift press, ⌘ date label or band over a lone item **not seen** | Owner bugs 2026-11-19: a lone calendar item (or an editor's task, surface null) picked by a plain press, a focus or an editor open has no outline outside keyboard mode (A22), so the gesture starts from what was clicked — never adds it unseen. Seen, and built on: a set, a sidebar row (its tint), any lone item in keyboard mode (its ring: `keyboard()`, read in the window capture phase before the press's own switch to pointer mode), a marked item (next row). `shift+j` / `shift+k` always build on it |
   | A lone item picked by a ⌘ / Shift press, a day select or the band | **Marked:** outlined as a set's member (`--selection-ring`), every input mode — a ⌘-click that showed nothing looked broken. A plain press, a focus on another item, `set`, `select`, `adopt` and a plain step drop the mark; `remove`, `follow` and a focus on the same item keep it. `Esc` clears it as it clears a set (owner bug 2026-11-22: an outline `Esc` left behind) |
   | Shift + press on a sidebar row | The task rows from the anchor to it in the sidebar's row order, replacing the set; no anchor → as ⌘ |
   | Shift + press on a calendar item | As ⌘ |
   | ⌘ / Ctrl, Shift or ⌥ + press on empty space in a surface | Kept (a list row, the search field and empty sidebar space too; in the calendar Shift or ⌥ may start the rubber band, which adds to it). Only a plain press clears |
   | Any modifier + press on a checkbox or the rename field | Nothing (the control acts) |
   | Press inside `[data-selection-own]` (the date labels) | Nothing in the model: the calendar selects (next rows) |
   | Plain press on a date label | The set = that day's items (spec §6.3), the first in reading order the primary; an empty day clears; the label becomes the day anchor |
   | Shift + press on a date label | The days from the day anchor (the last plain or ⌘-clicked label, kept) to this one, replacing the set; no anchor → this day |
   | ⌘ (Ctrl off Apple) + press on a date label | Every item of the day selected → removed, else added; an empty day changes nothing |
   | Shift or ⌥ + drag on empty calendar space (mouse or pen) | The rubber band (spec §6.2): the items it crosses are added on release. ⌥ counts at the press only (released mid-band, the band goes on); from a card or bar ⌥ copies (ADR 0025) |
   | `shift+j` / `shift+k` | The next / previous item (M4c's order) joins the set as the primary; plain `j` / `k` select it alone |
   | `Esc` with a multi-set or a marked item (no overlay open) | Clear |
   | A touch or a pen press | Acts on its release (a pan's `pointercancel` drops it): a touch as a plain press (D12), a pen with the modifiers it was pressed with (a pen ⌘-tap toggles, a pen Shift-band adds to the set); neither holds a member |
   | A drag of a member (either surface) | **One pointer rule:** a mouse drag of a member drags the set; a touch or pen drag moves that item alone (the sidebar's `liftGroup` and the calendar's group drag both refuse touch and pen) |
   | `focusin` while a mouse or pen press is down | Ignored (the press decided: an item toggled out must not come back through its own focus) |
   | Focus on a member / a non-member | The member becomes the primary, the set kept / selected alone |
   | Right-click on a sidebar row (or result): a member / a non-member | Kept / selected alone (its task menu opens) |
   | Right-click on a calendar card or bar | As on a sidebar row: a member kept, a non-member selected alone, its task menu opens (amended 2026-11-22; before: nothing, no app menu there) |
   | Anything that cleared before (a press elsewhere in a surface, a route or engine change) | Clear |
   | A task trashed or gone, an occurrence stale | That item leaves the set; a removed primary passes to the last remaining item; the last one gone clears |

4. **Set forms on the existing task commands (D1).** The set-capable task commands accept `{items}` beside
   `{id, occurrence?}`; one run computes every item's mutations against a projection of the store built
   from the step so far (so several occurrences of one series, several moves into one list and consecutive
   list positions compose) and returns **one** `data` result: one step, one undo entry, one notice. Keys,
   palette variants, context menus and the selection bar stay views of the registry (invariant 2).
5. **Single-only commands are unavailable with a set (D2).** Open, Rename, Indent, Move up / down: their
   variants answer `[]` and their keys are not handled while the set has ≥ 2 items; `Enter` / `Space` do
   nothing then.
6. **The subject with a set (D16).** `selection()` answers a multi-set whatever the pane — the selection
   bar shows its count, so nothing acts unseen; a single selection keeps A30 (no subject while its pane is
   hidden on a narrow screen, nor the sidebar's while the panel is hidden).
7. **Ports.** `UiPorts` gains `follow(moves)` (A21 per item: each item a move names becomes its `to`, a
   sidebar item stays the sidebar's and any other becomes the calendar's, items that become one merge, the
   primary follows; called inside `run` like `select`) and `clearSelection()`; `stepSelection(by, extend?)`
   with `extend` adds the stepped item as the primary instead of replacing the set.

- **Why:** the set form is the seam ADR 0015 named, and it keeps one key = one command, the registry as
  the only source of actions and one command = one undo step (invariant 4). The primary-as-top-level shape
  makes the widening additive: nothing that reads one task changes.
- **Rejected** (spec §3.2): new bulk commands (`tasks.complete` …) — a key maps to one command, so `x` could
  not serve both, and the registry doubles; a runner "batch" running a command per id inside one step —
  ADR 0005 forbids nested steps because each run would read a store its predecessor has not changed yet,
  so it would need a projected store anyway, without the command knowing it acts on a set.
- **Cost:** every set-capable command grows a set branch (D1) and its builder works on a projection; the
  selection model carries a press → click hand-off for a member press and an "ignore focus during a press"
  rule, which only browser tests in Chromium and WebKit pin; a mixed set (sidebar rows and calendar cards)
  is highlighted in both surfaces.

## Amendments to ADR 0015

- **Decision 3** (the selection): "one task at a time" becomes a set of items with a primary (decisions 1–3
  above); `selection()` answers `{id, surface, key?, occurrence?, items, anchor?}`; a set answers whatever the
  pane (decision 6 above); `UiPorts` gains `follow` and `clearSelection`, and
  `stepSelection` takes `extend`.
- **Decision 4** (the subject): the subject of a single-task command stays the primary (else the open
  editor's task); a set-capable command takes `{items}` with every live item when the set has ≥ 2;
  single-only commands are unavailable with a set (decision 5 above).
- **Decision 5** (the seam): closed by this ADR. The consequence "task commands get an `{ids}` form" is
  realised as `{items}` of `Subject`s (`{id, occurrence?}`), since an item of a repeating task names its
  occurrence.

## Consequences

- `commands/types.ts` holds `Subject`, `SelectionItem`, `Selection`, `SelectionGroup` (a multi-set and its
  task ids, as the surfaces receive it) and the new ports; test fakes implement them.
- `app/selection.svelte.ts` holds the model (`createSelection({range?, apple?, keyboard?})`, `marked`, `sameSubject`), and
  `guardSelection` removes per item.
- The surfaces receive one `SelectionGroup` and derive a per-item boolean, so a toggle re-renders only the
  items whose state changed (spec §4.4, §10).
