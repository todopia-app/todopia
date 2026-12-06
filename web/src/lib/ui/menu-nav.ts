export type NavKey = "ArrowDown" | "ArrowUp" | "Home" | "End";

/**
 * The row a menu key moves to. `disabled[i]` is true for rows that cannot take focus (disabled
 * items and header rows). `current` is -1 while no row is active. Arrow keys wrap; with no
 * enabled row the current index is returned unchanged.
 */
export function nextIndex(current: number, key: NavKey, disabled: readonly boolean[]): number {
  const n = disabled.length;
  const first = disabled.findIndex((d) => !d);
  if (first === -1) return current;
  if (key === "Home") return first;
  if (key === "End") return disabled.lastIndexOf(false);
  const step = key === "ArrowDown" ? 1 : -1;
  // From "nothing active", Down starts before the first row and Up after the last.
  let i = current === -1 ? (step === 1 ? -1 : n) : current;
  for (let tries = 0; tries < n; tries++) {
    i = (i + step + n) % n;
    if (!disabled[i]) return i;
  }
  return current;
}
