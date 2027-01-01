/** Below this distance two neighbours leave no room for a number between them. */
const TIGHT = 1e-9;

/**
 * Gives every item of a list a number to sort by and changes as few of them as possible, because every changed number
 * is a record to send. `known` holds the numbers the items already have.
 */
export function assignOrder(ids: string[], known: (id: string) => number | undefined): number[] {
  const current = ids.map(known);
  if (current.every((order, index) => order !== undefined && (index === 0 || order > current[index - 1]!))) return current as number[];

  const kept = longestRising(current);
  const orders: number[] = [];
  for (let index = 0; index < ids.length; ) {
    if (kept.has(index)) {
      orders.push(current[index++]!);
      continue;
    }
    let end = index;
    while (end < ids.length && !kept.has(end)) end++;
    const count = end - index;
    const before = orders.at(-1);
    const after = current[end];
    if (before !== undefined && end < ids.length) {
      const gap = (after! - before) / (count + 1);
      if (gap < TIGHT) return ids.map((_, position) => position + 1);
      for (let n = 1; n <= count; n++) orders.push(before + gap * n);
    } else if (end < ids.length) {
      for (let n = count; n >= 1; n--) orders.push(after! - n);
    } else {
      for (let n = 1; n <= count; n++) orders.push((before ?? 0) + n);
    }
    index = end;
  }
  return orders;
}

/** Positions of the longest strictly rising run of numbers, gaps allowed. */
function longestRising(orders: (number | undefined)[]): Set<number> {
  const tails: number[] = [];
  const previous: number[] = [];
  orders.forEach((order, position) => {
    if (order === undefined) return;
    let low = 0;
    let high = tails.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (orders[tails[middle]!]! < order) low = middle + 1;
      else high = middle;
    }
    previous[position] = low > 0 ? tails[low - 1]! : -1;
    tails[low] = position;
  });
  const kept = new Set<number>();
  for (let position = tails.at(-1) ?? -1; position >= 0; position = previous[position]!) kept.add(position);
  return kept;
}
