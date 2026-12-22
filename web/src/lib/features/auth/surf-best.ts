/** The best score of the sign-in screen's surf, kept on this device. */
export const BEST_KEY = "tp.surf.best";

type Store = Pick<Storage, "getItem" | "setItem">;

/** `localStorage`, or null where reading it throws (blocked site data): the best is then this visit's. */
export function deviceStore(): Store | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function readBest(store: Store | null): number {
  const n = Number(store?.getItem(BEST_KEY));
  return Number.isSafeInteger(n) && n > 0 ? n : 0;
}

/** Keeps `score` when it beats `best`; returns the best of the two. */
export function keepBest(store: Store | null, best: number, score: number): number {
  if (score <= best) return best;
  try {
    store?.setItem(BEST_KEY, String(score));
  } catch (e) {
    // A full or read-only store: the score is a toy's, the visit goes on.
    console.warn("surf: best score not kept", e);
  }
  return score;
}
