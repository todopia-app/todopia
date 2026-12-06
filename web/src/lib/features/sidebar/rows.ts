import type { SelectionGroup, SelectionItem } from "../../commands";
import type { DragItem } from "../../model/drop";
import type { PointerKind } from "../../model/gesture";
import type { Row } from "../../model/sidebar";

// What the sidebar's rows need before any lazy chunk has landed, pure: the scan `j` / `k` and the
// search results walk, the Shift-click range and the group drag's lift of both, and which keys are tree keys at all (M5c R1:
// `tree-keys.ts`, the handler itself, is a lazy chunk behind `tree-keys-chunk.ts`).

/**
 * The index of the first row after `from` in direction `by` that passes `ok`; `undefined` at the
 * end. A `from` past either end counts as just past that end (`k` in a scroller taller than its rows).
 */
export function scanRows<R>(rows: readonly R[], from: number, by: 1 | -1, ok: (r: R) => boolean): number | undefined {
  for (let i = Math.min(Math.max(from, -1), rows.length) + by; i >= 0 && i < rows.length; i += by) if (ok(rows[i]!)) return i;
  return undefined;
}

const isTask = (r: Row) => r.kind === "task";

/**
 * The index of the next (`by` 1) / previous (-1) task row after `from` (-1 or `rows.length` start
 * at either end), done rows of an open "Completed" included; `undefined` at the end.
 */
export const nextTaskRow = (rows: readonly Row[], from: number, by: 1 | -1) => scanRows(rows, from, by, isTask);

/**
 * A Shift-click range (ADR 0023, multi-selection spec §4.2, §7): the task rows from the row keyed
 * `a` to the row keyed `b`, both included, in row order whichever comes first, as sidebar selection
 * items; every other row (a list, a group, a "Completed" toggle, an add row, a draft, the results'
 * footer) is skipped. `undefined` when either key is not a row. The tree's rows and the search
 * results' alike: only rows that are shown are rows (a collapsed child, a hidden scheduled task is none).
 */
export function rangeOf(rows: readonly { readonly kind: string; readonly key: string; readonly id?: string }[], a: string, b: string): SelectionItem[] | undefined {
  const i = rows.findIndex((r) => r.key === a);
  const j = i < 0 ? -1 : rows.findIndex((r) => r.key === b);
  if (j < 0) return undefined;
  const out: SelectionItem[] = [];
  for (let n = Math.min(i, j); n <= Math.max(i, j); n++) {
    const r = rows[n]!;
    if (r.kind === "task" && r.id !== undefined) out.push({ id: r.id, surface: "sidebar", key: r.key });
  }
  return out;
}

/**
 * What a drag of a sidebar row carries (multi-selection spec §7, R10; the tree's rows and the search
 * results' alike, pre-flight F11): in a mouse drag (group drags are mouse-only in both surfaces, ADR 0023;
 * a touch or pen drag carries its row alone), a task whose id is a member of the selected set drags the set — the
 * item with `group`, every selected item as a drag member in the set's order; a sidebar pick keeps its
 * row key (the grabbed member: the row it is dragged by), a calendar pick has none (rowless), an
 * occurrence stays (the drop reads it as its series, D18). Anything else drags alone, unchanged.
 * A list of the list set (ADR 0039, ≥ 2 lists; mouse only too) drags the set: `group` is every member's id in
 * tree order (`order`). `widgets/drag` asks it once, as the drag starts.
 */
export function liftGroup(
  item: DragItem,
  group: SelectionGroup | undefined,
  pointer: PointerKind,
  lists?: ReadonlySet<string>,
  order?: (ids: ReadonlySet<string>) => string[],
): DragItem {
  if (pointer !== "mouse") return item;
  if (item.kind === "list") return lists !== undefined && order !== undefined && lists.size > 1 && lists.has(item.id) ? { ...item, group: order(lists) } : item;
  if (item.kind !== "task" || group === undefined || !group.ids.has(item.id)) return item;
  const members = group.items.map((i) => {
    const key = i.id === item.id ? item.key : i.surface === "sidebar" ? i.key : undefined;
    return { id: i.id, ...(key === undefined ? {} : { key }), ...(i.occurrence === undefined ? {} : { occurrence: i.occurrence }) };
  });
  return { ...item, group: members };
}

const TREE_KEYS: ReadonlySet<string> = new Set(["ArrowDown", "ArrowUp", "Home", "End", "ArrowRight", "ArrowLeft"]);

/** Whether `key` is one of the six tree keys, whatever the row (what `treeKey` answers `null` for otherwise). */
export const isTreeKey = (key: string): boolean => TREE_KEYS.has(key);
