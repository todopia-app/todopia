import { demoCalendarItem } from "./view";

/**
 * The demo's per-device storage (ADR 0042): a `Storage` in memory, so nothing reaches the visitor's `localStorage`,
 * seeded with the demo's own start for a frame `width` px wide (`demoView`: a week, or as many days as stay readable).
 */
export function createDemoStorage(width: number): Storage {
  const items = new Map<string, string>([demoCalendarItem(width)]);
  return {
    get length() {
      return items.size;
    },
    clear: () => items.clear(),
    getItem: (k) => items.get(k) ?? null,
    key: (i) => [...items.keys()][i] ?? null,
    removeItem: (k) => void items.delete(k),
    setItem: (k, v) => void items.set(k, String(v)),
  };
}
