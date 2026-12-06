/**
 * The space between two rows' pills (owner, 2026-11-18: two tinted rows, hovered and selected, must
 * not merge into one block): part of the row's slot, half above and half below its pill (the slot's
 * `padding-block`), so positions stay `index × rowHeight` and the pills keep their 32 / 44 px.
 */
export const ROW_GAP = 2;

/**
 * The rows to render of a windowed list with fixed row heights (M2b spec §5.5, foundation §9.4):
 * the rows that touch the viewport plus one viewport of buffer on each side, as the half-open
 * index range `[start, end)`. `pinned` (a row that holds keyboard focus) is reported back when it
 * lies outside that range, so the caller keeps it mounted on its own without widening the window
 * (a focused row far away must not mount everything in between). O(1).
 */
export function visibleRange(
  scrollTop: number,
  viewport: number,
  rowHeight: number,
  count: number,
  pinned?: number,
): { start: number; end: number; pinned?: number } {
  if (!(rowHeight > 0) || !(viewport > 0) || count <= 0) return { start: 0, end: 0 };
  // A scroll offset past the end (the rows shrank under it) counts as the end of the content.
  const top = Math.min(Math.max(scrollTop, 0), Math.max(count * rowHeight - viewport, 0));
  const buffer = Math.ceil(viewport / rowHeight);
  const first = Math.floor(top / rowHeight);
  const last = Math.ceil((top + viewport) / rowHeight); // exclusive
  const start = Math.max(first - buffer, 0);
  const end = Math.min(last + buffer, count);
  if (pinned !== undefined && pinned >= 0 && pinned < count && (pinned < start || pinned >= end)) {
    return { start, end, pinned };
  }
  return { start, end };
}
