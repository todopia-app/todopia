import type { DropResult } from "./drop";

// The task editor's subtask list as a drop target (subtask-drag spec §2), pure. Its own module so it
// ships in the task editor's lazy chunk, not the shell with `model/drop`.

const NONE: DropResult = { target: { kind: "none" }, indicator: { kind: "none" } };

/**
 * Where a subtask dragged in the task editor's subtask list lands (subtask-drag spec §2; owner 2026-11-24: the rows
 * are the parent's open and closed children in their sibling order, as the sidebar shows them, and any row drags).
 * The slot is the row boundary nearest the pointer; the target is a `task-move` with the same parent `before` the
 * row at the slot (`null`: the end), so the place never depends on which rows the sidebar counts; `index` is the
 * slot without the moved row (not read with `before`). Its own place is `none`. `y` is px from the list's top. A
 * `copy` (⌥, duplicate spec §6.1) leaves the moved row where it is: it may be the `before`, and its own slot is a target.
 */
export function resolveSubtaskDrop(
  rows: readonly { id: string }[],
  id: string,
  y: number,
  rowHeight: number,
  place: { listId: string; parentTaskId: string },
  copy = false,
): DropResult {
  const si = rows.findIndex((r) => r.id === id);
  if (si < 0 || !(y >= 0)) return NONE; // a gone row is no source; NaN
  const slot = Math.min(Math.round(y / rowHeight), rows.length);
  if (!copy && (slot === si || slot === si + 1)) return NONE;
  const index = copy ? slot : slot - (si < slot ? 1 : 0);
  return {
    target: { kind: "task-move", listId: place.listId, parentTaskId: place.parentTaskId, index, before: rows[slot]?.id ?? null },
    indicator: { kind: "line", beforeRow: slot, depth: 0 },
  };
}
