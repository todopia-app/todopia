import { describe, expect, it, vi } from "vitest";
import { BEST_KEY, keepBest, readBest } from "./surf-best";

function store(value?: string) {
  const m = new Map(value === undefined ? [] : [[BEST_KEY, value]]);
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
}

describe("the surf's best score", () => {
  it("is 0 at first, without a store, and for what is no score", () => {
    expect(readBest(store())).toBe(0);
    expect(readBest(null)).toBe(0);
    for (const v of ["", "x", "-5", "1.5", "Infinity"]) expect(readBest(store(v)), v).toBe(0);
  });
  it("is kept only when beaten", () => {
    const s = store("300");
    expect(keepBest(s, 300, 250)).toBe(300);
    expect(readBest(s)).toBe(300);
    expect(keepBest(s, 300, 410)).toBe(410);
    expect(readBest(s)).toBe(410);
  });
  it("lives through a store that refuses", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const full = { getItem: () => null, setItem: () => { throw new Error("full"); } };
    expect(keepBest(full, 0, 90)).toBe(90);
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });
});
