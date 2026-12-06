import { describe, expect, it } from "vitest";
import type { SelectionGroup, SelectionItem } from "../../commands";
import { liftGroup, rangeOf } from "./rows";

// The Shift-click range over the sidebar's rows and the search results' rows (ADR 0023, spec §4.2, §7).

const rows = [
  { kind: "list", key: "l:inbox", id: "inbox" },
  { kind: "task", key: "t:a", id: "a" },
  { kind: "add-task", key: "a:l:inbox" },
  { kind: "done-toggle", key: "d:inbox" },
  { kind: "task", key: "t:b", id: "b" },
  { kind: "list", key: "l:w", id: "w" },
  { kind: "group", key: "g:p3" },
  { kind: "task", key: "t:g1:c", id: "c" },
  { kind: "task", key: "t:g2:c", id: "c" },
];

describe("rangeOf", () => {
  it("answers the task rows between two keys, both included, in row order, as sidebar items", () => {
    expect(rangeOf(rows, "t:a", "t:g1:c")).toEqual([
      { id: "a", surface: "sidebar", key: "t:a" },
      { id: "b", surface: "sidebar", key: "t:b" },
      { id: "c", surface: "sidebar", key: "t:g1:c" },
    ]);
  });

  it("is the same range either way round; one key twice is that row", () => {
    expect(rangeOf(rows, "t:g2:c", "t:b")?.map((i) => i.key)).toEqual(["t:b", "t:g1:c", "t:g2:c"]);
    expect(rangeOf(rows, "t:b", "t:b")?.map((i) => i.key)).toEqual(["t:b"]);
  });

  it("skips every row that is no task (a list end counts as a row to range from)", () => {
    expect(rangeOf(rows, "l:inbox", "l:w")?.map((i) => i.key)).toEqual(["t:a", "t:b"]);
    expect(rangeOf(rows, "a:l:inbox", "d:inbox")).toEqual([]);
  });

  it("is undefined when either key is not a row", () => {
    expect(rangeOf(rows, "t:gone", "t:a")).toBeUndefined();
    expect(rangeOf(rows, "t:a", "t:gone")).toBeUndefined();
    expect(rangeOf([], "t:a", "t:a")).toBeUndefined();
  });
});

describe("liftGroup: what a drag of a sidebar row carries (multi-selection R10, pre-flight F11)", () => {
  const setOf = (...items: SelectionItem[]): SelectionGroup => ({ items, ids: new Set(items.map((i) => i.id)) });
  const set = setOf(
    { id: "a", surface: "sidebar", key: "t:g1:a" },
    { id: "b", surface: "calendar", key: "b@card", occurrence: "2026-11-18" },
    { id: "c", surface: "sidebar", key: "r:c" },
  );

  it("a member drags the set: sidebar picks keep their row key, a calendar pick has none (rowless), occurrences stay", () => {
    expect(liftGroup({ kind: "task", id: "c", key: "r:c" }, set, "mouse")).toEqual({
      kind: "task",
      id: "c",
      key: "r:c",
      group: [{ id: "a", key: "t:g1:a" }, { id: "b", occurrence: "2026-11-18" }, { id: "c", key: "r:c" }],
    });
  });

  it("the grabbed member's own row is the row it is dragged by (Tag mode: picked on another tag's row)", () => {
    expect(liftGroup({ kind: "task", id: "a", key: "t:g2:a" }, set, "mouse")).toMatchObject({ group: [{ id: "a", key: "t:g2:a" }, { id: "b" }, { id: "c" }] });
  });

  it("a non-member, a list, or no set drags alone (the same object)", () => {
    const alone = { kind: "task", id: "x", key: "t:x" } as const;
    expect(liftGroup(alone, set, "mouse")).toBe(alone);
    const l = { kind: "list", id: "a" } as const;
    expect(liftGroup(l, set, "mouse")).toBe(l);
    const a = { kind: "task", id: "a", key: "t:a" } as const;
    expect(liftGroup(a, undefined, "mouse")).toBe(a);
  });

  it("a touch or pen drag of a member drags it alone: group drags are mouse-only (ADR 0023)", () => {
    const c = { kind: "task", id: "c", key: "r:c" } as const;
    expect(liftGroup(c, set, "touch")).toBe(c);
    expect(liftGroup(c, set, "pen")).toBe(c);
  });
});

describe("liftGroup: a list set (ADR 0039)", () => {
  const lists = new Set(["b", "a", "c"]);
  const order = (ids: ReadonlySet<string>) => ["a", "b", "c", "d"].filter((id) => ids.has(id));

  it("a mouse drag of a member lifts the whole set in tree order", () => {
    expect(liftGroup({ kind: "list", id: "b" }, undefined, "mouse", lists, order)).toEqual({ kind: "list", id: "b", group: ["a", "b", "c"] });
  });

  it("touch and pen, a non-member, a set of one or no set drag alone (the same object)", () => {
    const b = { kind: "list", id: "b" } as const;
    expect(liftGroup(b, undefined, "touch", lists, order)).toBe(b);
    expect(liftGroup(b, undefined, "pen", lists, order)).toBe(b);
    const d = { kind: "list", id: "d" } as const;
    expect(liftGroup(d, undefined, "mouse", lists, order)).toBe(d);
    expect(liftGroup(b, undefined, "mouse", new Set(["b"]), order)).toBe(b);
    expect(liftGroup(b, undefined, "mouse", undefined, order)).toBe(b);
  });
});
