/** The first id of `ids` that `seen` does not contain (O(n): one set lookup per id), else undefined. */
export function firstNewId(ids: readonly string[], seen: ReadonlySet<string>): string | undefined {
  for (const id of ids) if (!seen.has(id)) return id;
  return undefined;
}

/**
 * The scroll offset that shows row `index` whole with the least movement (`block: "nearest"` over
 * fixed row heights): unchanged when it is already in view, else its top or bottom edge at the
 * viewport's. A row taller than the viewport goes to the top.
 */
export function revealTop(scrollTop: number, viewport: number, rowHeight: number, index: number): number {
  const top = index * rowHeight;
  const bottom = top + rowHeight;
  if (top < scrollTop || rowHeight > viewport) return top;
  if (bottom > scrollTop + viewport) return bottom - viewport;
  return scrollTop;
}
