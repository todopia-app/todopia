import type { Row } from "../../model/sidebar";
import { scanRows } from "./rows";

// The sidebar's keyboard over its flat rows (M4c spec §6.2, §6.3), pure: where `j` / `k` step
// (task rows only) and what the tree keys do from the row holding focus (local UI, A12). The
// component focuses rows by key and runs the toggles as commands. A lazy chunk (M5c R1), reached
// through `tree-keys-chunk.ts`; `scanRows` / `nextTaskRow` live in `rows.ts`, which stays static.

/**
 * A row's indent level as rendered: a list (and the new-list draft) its depth; a task, a
 * "Completed" toggle, an add row and a task draft one deeper; a group and "New list" 0.
 */
export function rowLevel(r: Row): number {
  switch (r.kind) {
    case "list":
    case "list-draft":
      return r.depth;
    case "task":
    case "done-toggle":
    case "add-task":
    case "task-draft":
    case "subtask-draft":
      return r.depth + 1;
    default:
      return 0;
  }
}

/** Every row has a main control (a title, name, group or add button, a toggle) except the drafts. */
const hasControl = (r: Row) => r.kind !== "list-draft" && r.kind !== "task-draft" && r.kind !== "subtask-draft";

/** A tree key's effect: focus row `focus` (an index), or run a sidebar command with its arguments. */
export type TreeAction =
  | { focus: number }
  | { command: "sidebar.toggleCollapsed"; args: { key: string } }
  | { command: "sidebar.toggleDone"; args: { listId: string } };

/** The command that expands or collapses the row, and whether it is expanded; undefined for a row without children. */
function disclosure(r: Row): { toggle: Exclude<TreeAction, { focus: number }>; expanded: boolean } | undefined {
  if (r.kind === "list" || (r.kind === "task" && r.hasChildren))
    return { toggle: { command: "sidebar.toggleCollapsed", args: { key: r.id } }, expanded: !r.collapsed };
  // A group's key is `g:<collapse key>`.
  if (r.kind === "group") return { toggle: { command: "sidebar.toggleCollapsed", args: { key: r.key.slice(2) } }, expanded: !r.collapsed };
  if (r.kind === "done-toggle") return { toggle: { command: "sidebar.toggleDone", args: { listId: r.listId } }, expanded: r.open };
  return undefined;
}

/** The first child row of an expanded row that has a control (a "Completed" toggle's children are its done rows, at its own level). */
function firstChild(rows: readonly Row[], i: number): number | undefined {
  const r = rows[i]!;
  const level = rowLevel(r);
  const isChild =
    r.kind === "done-toggle"
      ? (c: Row) => c.kind === "task" && c.done && c.parent === r.listId
      : (c: Row) => rowLevel(c) > level;
  for (let j = i + 1; j < rows.length && isChild(rows[j]!); j++) if (hasControl(rows[j]!)) return j;
  return undefined;
}

const focus = (i: number | undefined): TreeAction | undefined => (i === undefined ? undefined : { focus: i });

/**
 * A key pressed on row `index` (spec §6.3): `↓` / `↑` the next / previous row with a control; `→`
 * expands a collapsed row, or goes to an expanded one's first child; `←` collapses an expanded row,
 * or goes to the parent row (the nearest above with a smaller level); `Home` / `End` the first /
 * last row. `undefined`: a tree key with nothing to do there; `null`: not a tree key.
 */
export function treeKey(rows: readonly Row[], index: number, key: string): TreeAction | undefined | null {
  const r = rows[index];
  switch (key) {
    case "ArrowDown":
    case "ArrowUp":
      return r && focus(scanRows(rows, index, key === "ArrowDown" ? 1 : -1, hasControl));
    case "Home":
      return r && focus(scanRows(rows, -1, 1, hasControl));
    case "End":
      return r && focus(scanRows(rows, rows.length, -1, hasControl));
    case "ArrowRight": {
      const d = r && disclosure(r);
      if (d === undefined) return undefined;
      return d.expanded ? focus(firstChild(rows, index)) : d.toggle;
    }
    case "ArrowLeft": {
      if (r === undefined) return undefined;
      const d = disclosure(r);
      if (d?.expanded) return d.toggle;
      const level = rowLevel(r);
      return focus(scanRows(rows, index, -1, (p) => rowLevel(p) < level && hasControl(p)));
    }
    default:
      return null;
  }
}
