// The sidebar tree's indents (owner, 2026-11-17: the hierarchy read badly when a task's checkbox
// sat between its list's chevron and colour dot). One step per level for lists and subtasks alike;
// a list's task's checkbox starts under its list's name (owner, 2026-11-23: under the dot, with its
// chevron under the list's chevron, a list's tasks read as the list's siblings).
// 34 px, not 16 (owner, 2026-11-21): a subtask's checkbox starts right under its parent's title
// (TaskRow: the 18 px checkbox + the 12 px gap + the title's 4 px padding).

/** px per tree level (lists, subtasks) for the first `WIDE_LEVELS` levels below the top. */
export const TREE_STEP = 34;

/**
 * Levels below the top that take the full `TREE_STEP`; deeper ones take `DEEP_STEP` (owner 2026-11-21,
 * variant A): ten nested levels at 34 px pushed the deepest row's name, count and ⋯ out of the 320 px
 * sidebar and off a phone; the common shallow tree keeps its look.
 */
export const WIDE_LEVELS = 3;
export const DEEP_STEP = 16;

/** The indent of `levels` steps below the top: `TREE_STEP` each for the first `WIDE_LEVELS`, then `DEEP_STEP`. */
export function treeOffset(levels: number): number {
  const n = Math.max(levels, 0);
  return Math.min(n, WIDE_LEVELS) * TREE_STEP + Math.max(n - WIDE_LEVELS, 0) * DEEP_STEP;
}

/**
 * On a coarse pointer (touch) the indent stops growing after this model depth (owner 2026-11-23): a
 * list ten levels deep with the coarse 44 px "+" and ⋯ did not fit a phone. Deeper lists sit at this
 * depth's indent, and so do their tasks (one level in from it); rows keep their `data-depth` and
 * chevrons. A fine pointer is not capped.
 */
export const COARSE_TREE_LEVELS = 6;

/**
 * The tree offset of a row at model depth `depth` (1 = top level; a list's own tasks share its depth),
 * as CSS. Past `COARSE_TREE_LEVELS` it is `max(capped, full * --tree-deep-indent)`: the switch is 1 by
 * default (the full offset) and 0 on a coarse pointer (the capped one), set by the sidebar.
 */
function depthOffset(depth: number): string {
  const full = treeOffset(depth - 1);
  const capped = treeOffset(Math.min(depth, COARSE_TREE_LEVELS) - 1);
  return full === capped ? `${full}px` : `max(${capped}px, ${full}px * var(--tree-deep-indent, 1))`;
}

/** A list or tag row's left padding at `depth` (1 = top level): the chevron starts here. */
export function listIndent(depth: number): string {
  return `calc(var(--space-1) + ${depthOffset(depth)})`;
}

/**
 * A task row's left padding at `depth` (1 = top level, a list's own tasks are its depth + 1): where
 * the checkbox (or the "+" / draft field / chevron standing in for it) starts. At depth >= 2 the
 * checkbox starts where the name of the list one level up starts: `--tree-task-base` is that offset
 * for the pointer's sizes (62 px fine, 70 px coarse, set by the sidebar; 34 px elsewhere).
 */
export function taskIndent(depth: number): string {
  if (depth <= 1) return "var(--space-2)";
  return `calc(var(--tree-task-base, 34px) + ${depthOffset(depth - 1)})`;
}

/**
 * Where a row's pill (its hover and focus tint, the selection, the drag ghost, the drop indicators) starts at
 * `depth` (owner 2026-11-24: full-width pills left a deep row's tint a wide empty strip on its left): a
 * `--space-1` before the list's chevron.
 */
export function listInset(depth: number): string {
  return depthOffset(depth);
}

/**
 * A task row's pill start (see `listInset`; owner 2026-11-24: a leaf's pill kept an empty chevron column; the
 * room on the left as wide as the right's, where the hover actions' glyphs sit ~16 px in): a `--space-4` before
 * its checkbox, or, for a row with a chevron (`chevron`), a `--space-3` before the chevron's glyph box
 * (its checkbox's indent less the chevron's pull, `--chevron-pull`, set on the row and by the sidebar); never
 * left of the row's own start.
 */
export function taskInset(depth: number, chevron = false): string {
  const room = chevron ? "var(--chevron-pull, 1.625rem) + var(--space-3)" : "var(--space-4)";
  return `max(0px, ${taskIndent(depth)} - (${room}))`;
}
