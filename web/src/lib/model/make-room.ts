// Making room for a drop (ADR 0021, the calendar header), pure: where the items of a sequence stand while
// one or more are lifted out and a free place opens for the drop. The caller draws it as a preview (a
// `translate` per item, a placeholder or ghost in the free place) and never writes it. The sidebar's rows
// follow the same rule over contiguous row indices in O(1) per row (`Sidebar.svelte` `room` / `slideOf`),
// without an array per pointer move over 10k rows.

/**
 * `slots` are the items' positions in order (px, or row indices). The `lifted` items leave the sequence;
 * the others keep their order and take the slots from the first one, skipping the free place of `size`
 * slots, which opens before the `at`-th remaining item (`undefined`: no free place, the others only
 * close up). When the slots run out, one more at `next` is appended. Returns the free place's first slot
 * and each item's new slot by its index (`undefined` for a lifted item). A free place as large as the
 * lifted items is their hole moved to where they will land (the sidebar: rows between move by its size).
 */
export function makeRoom(
  slots: readonly number[],
  lifted: (index: number) => boolean,
  at: number | undefined,
  next: number,
  size = 1,
): { gap: number | undefined; to: (number | undefined)[] } {
  const to: (number | undefined)[] = Array.from({ length: slots.length }, () => undefined);
  const places = [...slots, next];
  let j = 0;
  for (let i = 0; i < slots.length; i++) {
    if (lifted(i)) continue;
    to[i] = places[at !== undefined && j >= at ? j + size : j];
    j++;
  }
  return { gap: at === undefined ? undefined : places[Math.min(at, j)], to };
}
