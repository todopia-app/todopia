import { describe, expect, it } from "vitest";
import { compareOrder, evenKeys, isValidKey, keyBetween } from "./order";

describe("order", () => {
  it("keyBetween(null, null) returns a valid key", () => {
    expect(isValidKey(keyBetween(null, null))).toBe(true);
  });

  it("keyBetween throws when a >= b", () => {
    expect(() => keyBetween("a1", "a1")).toThrow();
    expect(() => keyBetween("b", "a")).toThrow();
  });

  it("keyBetween rejects invalid inputs", () => {
    expect(() => keyBetween("a0", null)).toThrow();
    expect(() => keyBetween(null, "")).toThrow();
    expect(() => keyBetween("a-", null)).toThrow();
  });

  it("isValidKey follows the server rule", () => {
    expect(isValidKey("a")).toBe(true);
    expect(isValidKey("Zz9")).toBe(true);
    expect(isValidKey("")).toBe(false);
    expect(isValidKey("a0")).toBe(false);
    expect(isValidKey("a-b")).toBe(false);
    expect(isValidKey("é")).toBe(false);
  });

  it("keyBetween handles boundaries", () => {
    const first = keyBetween(null, "1");
    expect(first < "1" && isValidKey(first)).toBe(true);
    const after = keyBetween("zzz", null);
    expect(after > "zzz" && isValidKey(after)).toBe(true);
    const tight = keyBetween("1", "11");
    expect(tight > "1" && tight < "11" && isValidKey(tight)).toBe(true);
  });

  it("keyBetween compares by code units (uppercase before lowercase)", () => {
    const k = keyBetween("Z", "a");
    expect(k > "Z" && k < "a").toBe(true);
  });

  it("keyBetween property: random inserts keep order and validity", () => {
    let seed = 42;
    const rnd = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 2 ** 32;
    };
    const keys: string[] = [];
    for (let i = 0; i < 10_000; i++) {
      const pos = Math.floor(rnd() * (keys.length + 1));
      const k = keyBetween(keys[pos - 1] ?? null, keys[pos] ?? null);
      expect(isValidKey(k)).toBe(true);
      keys.splice(pos, 0, k);
    }
    for (let i = 1; i < keys.length; i++) expect(keys[i - 1]! < keys[i]!).toBe(true);
  });

  it("keyBetween property: repeated append and prepend stay ordered", () => {
    let tail: string | null = null;
    for (let i = 0; i < 500; i++) {
      const k = keyBetween(tail, null);
      if (tail !== null) expect(k > tail).toBe(true);
      tail = k;
    }
    let head: string | null = null;
    for (let i = 0; i < 500; i++) {
      const k = keyBetween(null, head);
      if (head !== null) expect(k < head).toBe(true);
      expect(isValidKey(k)).toBe(true);
      head = k;
    }
  });

  it("unbounded appends and prepends grow slowly", () => {
    let tail: string | null = null;
    for (let i = 0; i < 1000; i++) {
      const k: string = keyBetween(tail, null);
      expect(isValidKey(k) && (tail === null || k > tail)).toBe(true);
      tail = k;
    }
    expect(tail!.length).toBeLessThanOrEqual(20);
    let head: string | null = null;
    for (let i = 0; i < 1000; i++) {
      const k: string = keyBetween(null, head);
      expect(isValidKey(k) && (head === null || k < head)).toBe(true);
      head = k;
    }
    expect(head!.length).toBeLessThanOrEqual(20);
  });

  it("prepend edge cases", () => {
    for (const b of ["1", "11", "01", "0V", "001", "z", "zz"]) {
      const k = keyBetween(null, b);
      expect(isValidKey(k) && k < b).toBe(true);
    }
  });

  it("compareOrder ties break by id", () => {
    expect(compareOrder({ sortKey: "a", id: "2" }, { sortKey: "b", id: "1" })).toBeLessThan(0);
    expect(compareOrder({ sortKey: "a", id: "1" }, { sortKey: "a", id: "2" })).toBeLessThan(0);
    expect(compareOrder({ sortKey: "a", id: "2" }, { sortKey: "a", id: "1" })).toBeGreaterThan(0);
    expect(compareOrder({ sortKey: "a", id: "1" }, { sortKey: "a", id: "1" })).toBe(0);
  });
});

describe("evenKeys", () => {
  const maxLen = (n: number) => Math.ceil(Math.log(n + 1) / Math.log(62) - 1e-12);

  it("returns nothing for 0", () => {
    expect(evenKeys(0)).toEqual([]);
  });

  it.each([1, 2, 61, 62, 1000])("n = %i: strictly increasing, valid, short, deterministic", (n) => {
    const keys = evenKeys(n);
    expect(keys).toHaveLength(n);
    for (const k of keys) {
      expect(isValidKey(k)).toBe(true);
      expect(k.length).toBeLessThanOrEqual(maxLen(n));
    }
    for (let i = 1; i < n; i++) expect(keys[i - 1]! < keys[i]!).toBe(true);
    expect(evenKeys(n)).toEqual(keys);
  });

  it("leaves room on both sides for one more insert", () => {
    const keys = evenKeys(5);
    expect(isValidKey(keyBetween(null, keys[0]!))).toBe(true);
    expect(isValidKey(keyBetween(keys[4]!, null))).toBe(true);
  });
});
