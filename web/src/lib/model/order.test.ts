import { timestampFromMs } from "@bufbuild/protobuf/wkt";
import { describe, expect, it } from "vitest";
import { compareOrder, isValidKey } from "../core/order";
import { END_INDEX } from "./drop";
import { keysForGroupDrop } from "./list-set";
import { keyForDrop, liveChildren, MAX_KEY_LENGTH, type Keyed } from "./order";
import { task } from "../../../test/sync-fixtures";

const row = (id: string, sortKey: string): Keyed => ({ id, sortKey });

/** The order after a drop: apply the result to the siblings and sort. */
function applyDrop(siblings: Keyed[], movedId: string, drop: ReturnType<typeof keyForDrop>): string[] {
  const keys = new Map(siblings.map((s) => [s.id, s.sortKey]));
  keys.set(movedId, drop.sortKey);
  if (drop.kind === "rebalance") for (const c of drop.changed) keys.set(c.id, c.sortKey);
  return [...keys]
    .map(([id, sortKey]) => ({ id, sortKey }))
    .sort(compareOrder)
    .map((r) => r.id);
}

describe("keyForDrop", () => {
  it("inserts between two neighbours with a plain key", () => {
    const d = keyForDrop([row("x", "a"), row("y", "b")], "m", 1);
    expect(d.kind).toBe("key");
    expect(d.sortKey > "a" && d.sortKey < "b").toBe(true);
    expect(isValidKey(d.sortKey)).toBe(true);
  });

  it("ignores the moved item's own key when it is in the set", () => {
    const s = [row("x", "a"), row("m", "b"), row("y", "c")];
    // Without m the set is [x, y]; index 1 sits between "a" and "c".
    const d = keyForDrop(s, "m", 1);
    expect(d.kind).toBe("key");
    expect(d.sortKey > "a" && d.sortKey < "c").toBe(true);
    expect(applyDrop(s, "m", d)).toEqual(["x", "m", "y"]);
    // Moving to the end uses the last other row as the lower neighbour.
    const end = keyForDrop(s, "x", 2);
    expect(end.kind).toBe("key");
    expect(end.sortKey > "c").toBe(true);
  });

  it("works at index 0 and at the end", () => {
    const s = [row("x", "a"), row("y", "b")];
    const first = keyForDrop(s, "m", 0);
    expect(first.kind).toBe("key");
    expect(first.sortKey < "a").toBe(true);
    const last = keyForDrop(s, "m", 2);
    expect(last.kind).toBe("key");
    expect(last.sortKey > "b").toBe(true);
    expect(keyForDrop(s, "m", END_INDEX)).toEqual(last); // past the end appends
    expect(keyForDrop(s, "m", -3)).toEqual(first); // negative clamps to the start
    const only = keyForDrop([], "m", 0);
    expect(only.kind).toBe("key");
    expect(isValidKey(only.sortKey)).toBe(true);
  });

  it("keeps a key of exactly 24 characters", () => {
    // Neighbours whose midpoint is exactly MAX_KEY_LENGTH long: the longest key that is still kept.
    const a = "a" + "1".repeat(22);
    const b = "a" + "1".repeat(21) + "2";
    const d = keyForDrop([row("x", a), row("y", b)], "m", 1);
    expect(d.kind).toBe("key");
    expect(d.sortKey).toHaveLength(MAX_KEY_LENGTH);
  });

  it("rebalances when the new key would be 25 characters", () => {
    const a = "a" + "1".repeat(23); // 24 chars
    const b = "a" + "1".repeat(22) + "2"; // 24 chars, adjacent: the key between is 25 long
    const s = [row("x", a), row("y", b), row("z", "b")];
    const d = keyForDrop(s, "m", 1);
    expect(d.kind).toBe("rebalance");
    expect(applyDrop(s, "m", d)).toEqual(["x", "m", "y", "z"]);
    expect(isValidKey(d.sortKey)).toBe(true);
    if (d.kind === "rebalance") {
      for (const c of d.changed) expect(c.sortKey.length).toBeLessThanOrEqual(MAX_KEY_LENGTH);
    }
  });

  it("rebalances equal neighbours", () => {
    const s = [row("x", "V"), row("y", "V")];
    const d = keyForDrop(s, "m", 1);
    expect(d.kind).toBe("rebalance");
    expect(applyDrop(s, "m", d)).toEqual(["x", "m", "y"]);
  });

  it("rebalances inverted neighbours", () => {
    const s = [row("x", "b"), row("y", "a")];
    const d = keyForDrop(s, "m", 1);
    expect(d.kind).toBe("rebalance");
    expect(applyDrop(s, "m", d)).toEqual(["x", "m", "y"]);
  });

  it("rebalances at the ends too", () => {
    const longTail = "z" + "z".repeat(23) + "1"; // after() grows it past 24
    const s = [row("x", "a"), row("y", longTail)];
    const d = keyForDrop(s, "m", 2);
    expect(d.kind).toBe("rebalance");
    expect(applyDrop(s, "m", d)).toEqual(["x", "y", "m"]);
  });

  it("reports only rows whose key changes, never the moved item", () => {
    // Inverted neighbours y/z at index 2; x already holds its even key ("C" for four rows).
    const s = [row("x", "C"), row("y", "b"), row("z", "a")];
    const d = keyForDrop(s, "m", 2);
    expect(d.kind).toBe("rebalance");
    if (d.kind !== "rebalance") return;
    expect(d.changed.map((c) => c.id).sort()).toEqual(["y", "z"]);
    expect(applyDrop(s, "m", d)).toEqual(["x", "y", "m", "z"]);
  });

  it("is deterministic", () => {
    const s = [row("x", "V"), row("y", "V")];
    expect(keyForDrop(s, "m", 1)).toEqual(keyForDrop(s, "m", 1));
  });
});

describe("keysForGroupDrop", () => {
  it("n keys between the neighbours, ascending", () => {
    const others = [row("x", "a"), row("y", "b")];
    const d = keysForGroupDrop(others, 3, 1);
    expect(d.changed).toEqual([]);
    expect(d.keys).toHaveLength(3);
    expect([...d.keys].sort()).toEqual(d.keys);
    expect(new Set(d.keys).size).toBe(3);
    for (const k of d.keys) {
      expect(k > "a" && k < "b").toBe(true);
      expect(isValidKey(k)).toBe(true);
    }
  });

  it("at the start and the end", () => {
    const others = [row("x", "m"), row("y", "n")];
    const first = keysForGroupDrop(others, 2, 0);
    expect(first.changed).toEqual([]);
    expect(first.keys.every((k) => k < "m")).toBe(true);
    expect([...first.keys].sort()).toEqual(first.keys);
    const last = keysForGroupDrop(others, 2, 2);
    expect(last.changed).toEqual([]);
    expect(last.keys.every((k) => k > "n")).toBe(true);
    expect([...last.keys].sort()).toEqual(last.keys);
    expect(keysForGroupDrop([], 2, 0).keys).toHaveLength(2);
  });

  it("rebalances equal neighbours: changed lists the others whose key moved", () => {
    // x already holds its even key for five rows ("D" is not it: evenKeys(5)[0] differs), y and z collide.
    const others = [row("x", "V"), row("y", "V"), row("z", "V")];
    const d = keysForGroupDrop(others, 2, 1);
    const keys = new Map<string, string>(others.map((o) => [o.id, o.sortKey]));
    for (const c of d.changed) keys.set(c.id, c.sortKey);
    d.keys.forEach((k, i) => keys.set(`m${i}`, k));
    const order = [...keys].map(([id, sortKey]) => ({ id, sortKey })).sort(compareOrder).map((r) => r.id);
    expect(order).toEqual(["x", "m0", "m1", "y", "z"]);
    expect(d.changed.map((c) => c.id)).not.toContain("m0");
    // Only rows whose key actually changes are reported.
    for (const c of d.changed) expect(c.sortKey).not.toBe("V");
  });

  it("rebalances when a key would exceed MAX_KEY_LENGTH", () => {
    const a = "a" + "1".repeat(23); // 24 chars
    const b = "a" + "1".repeat(22) + "2"; // 24 chars, adjacent: the key between is 25 long
    const others = [row("x", a), row("y", b), row("z", "b")];
    const d = keysForGroupDrop(others, 2, 1);
    const keys = new Map<string, string>(others.map((o) => [o.id, o.sortKey]));
    for (const c of d.changed) keys.set(c.id, c.sortKey);
    d.keys.forEach((k, i) => keys.set(`m${i}`, k));
    expect([...keys].map(([id, sortKey]) => ({ id, sortKey })).sort(compareOrder).map((r) => r.id)).toEqual(["x", "m0", "m1", "y", "z"]);
    for (const k of keys.values()) expect(k.length).toBeLessThanOrEqual(MAX_KEY_LENGTH);
  });

  it("an index past the end appends; a negative index clamps to 0", () => {
    const others = [row("x", "a"), row("y", "b")];
    const end = keysForGroupDrop(others, 2, 99);
    expect(end.keys.every((k) => k > "b")).toBe(true);
    const start = keysForGroupDrop(others, 2, -3);
    expect(start.keys.every((k) => k < "a")).toBe(true);
  });
});

describe("liveChildren", () => {
  it("keeps the live children of one task, in order: the sibling set of a subtask drop", () => {
    const kids = [task("a"), task("b", { deletedAt: timestampFromMs(1) }), task("c")];
    expect(liveChildren(kids).map((t) => t.id)).toEqual(["a", "c"]);
  });
});
