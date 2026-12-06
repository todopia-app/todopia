import { describe, expect, it } from "vitest";
import { HEADING_FOLDS_KEY } from "../lib/model/heading-fold-store";
import { createHeadingFolds } from "./heading-folds";

/** A `Storage` in memory. */
function memory(): Storage & { writes: number } {
  const m = new Map<string, string>();
  return {
    writes: 0,
    get length() {
      return m.size;
    },
    clear: () => m.clear(),
    getItem: (k) => m.get(k) ?? null,
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => void m.delete(k),
    setItem(k, v) {
      this.writes++;
      m.set(k, v);
    },
  };
}

describe("createHeadingFolds", () => {
  it("keeps folds per task in the storage, read back by a later page", () => {
    const s = memory();
    const a = createHeadingFolds(s);
    a.set("t1", ["2|0|Steps"]);
    a.set("t2", ["1|0|Plan"]);
    expect(createHeadingFolds(s).get("t1")).toEqual(["2|0|Steps"]);
    expect(createHeadingFolds(s).get("t2")).toEqual(["1|0|Plan"]);
    expect(createHeadingFolds(s).get("t3")).toEqual([]);
  });

  it("writes only a change", () => {
    const s = memory();
    const f = createHeadingFolds(s);
    f.set("t1", []);
    f.set("t1", ["a"]);
    f.set("t1", ["a"]);
    expect(s.writes).toBe(1);
  });

  it("works for the page without storage, and survives storage that throws", () => {
    const none = createHeadingFolds(null);
    none.set("t1", ["a"]);
    expect(none.get("t1")).toEqual(["a"]);

    const broken = { ...memory(), getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("quota"); } } as unknown as Storage;
    const f = createHeadingFolds(broken);
    f.set("t1", ["a"]);
    expect(f.get("t1")).toEqual(["a"]);
  });

  it("reads a malformed entry as no folds", () => {
    const s = memory();
    s.setItem(HEADING_FOLDS_KEY, "not json");
    expect(createHeadingFolds(s).get("t1")).toEqual([]);
  });
});
