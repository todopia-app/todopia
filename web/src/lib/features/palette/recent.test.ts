import { describe, expect, it } from "vitest";
import { MAX_RECENT, RECENT_KEY, pushRecent, readRecent, sameItem, type RecentItem } from "./recent";

// The palette's recent history (spec M4a §5.4, R14): `localStorage` key `tp.palette.recent`, up to
// 20 entries, most recent first, every access guarded.

function memory(initial?: string): Storage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  if (initial !== undefined) data.set(RECENT_KEY, initial);
  return {
    data,
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (k) => data.get(k) ?? null,
    key: (i) => [...data.keys()][i] ?? null,
    removeItem: (k) => void data.delete(k),
    setItem: (k, v) => void data.set(k, v),
  };
}

const throwing: Storage = {
  length: 0,
  clear() {},
  key: () => null,
  removeItem() {},
  getItem() {
    throw new Error("SecurityError");
  },
  setItem() {
    throw new Error("QuotaExceededError");
  },
};

describe("recent", () => {
  it("uses the key tp.palette.recent and keeps 20 entries", () => {
    expect(RECENT_KEY).toBe("tp.palette.recent");
    expect(MAX_RECENT).toBe(20);
  });

  it("reads nothing from an empty, missing or throwing storage", () => {
    expect(readRecent(memory())).toEqual([]);
    expect(readRecent(undefined)).toEqual([]);
    expect(readRecent(throwing)).toEqual([]);
  });

  it("never stores a command run on a set (args with items, R14); a stored one is dropped on read", () => {
    const s = memory();
    pushRecent(s, { type: "command", id: "task.toggleDone", args: { items: [{ id: "a" }, { id: "b" }] } });
    expect(s.data.has(RECENT_KEY)).toBe(false);
    pushRecent(s, { type: "command", id: "task.toggleDone", args: { id: "a" } });
    pushRecent(s, { type: "command", id: "task.shift", args: { items: [{ id: "a" }, { id: "b" }], days: 1 } });
    expect(readRecent(s)).toEqual([{ type: "command", id: "task.toggleDone", args: { id: "a" } }]);
    const stored = memory(
      JSON.stringify([
        { type: "command", id: "task.delete", args: { items: [{ id: "a" }, { id: "b" }] } },
        { type: "task", id: "a" },
      ]),
    );
    expect(readRecent(stored)).toEqual([{ type: "task", id: "a" }]);
  });

  it("pushes to the top, most recent first", () => {
    const s = memory();
    pushRecent(s, { type: "command", id: "calendar.view", args: { view: "week" } });
    pushRecent(s, { type: "list", id: "l1" });
    pushRecent(s, { type: "task", id: "t1" });
    expect(readRecent(s)).toEqual([
      { type: "task", id: "t1" },
      { type: "list", id: "l1" },
      { type: "command", id: "calendar.view", args: { view: "week" } },
    ]);
  });

  it("a repeat moves to the top; a command with other args is another entry", () => {
    const s = memory();
    pushRecent(s, { type: "command", id: "calendar.setDays", args: { n: 3 } });
    pushRecent(s, { type: "command", id: "calendar.setDays", args: { n: 5 } });
    pushRecent(s, { type: "list", id: "l1" });
    pushRecent(s, { type: "command", id: "calendar.setDays", args: { n: 3 } });
    expect(readRecent(s)).toEqual([
      { type: "command", id: "calendar.setDays", args: { n: 3 } },
      { type: "list", id: "l1" },
      { type: "command", id: "calendar.setDays", args: { n: 5 } },
    ]);
  });

  it("a list and a task with the same id are different entries", () => {
    expect(sameItem({ type: "list", id: "x" }, { type: "task", id: "x" })).toBe(false);
    expect(sameItem({ type: "command", id: "a", args: { id: "t" } }, { type: "command", id: "a", args: { id: "t" } })).toBe(true);
    expect(sameItem({ type: "command", id: "a" }, { type: "command", id: "a", args: { id: "t" } })).toBe(false);
  });

  it("caps the history at 20, dropping the oldest", () => {
    const s = memory();
    for (let i = 0; i < 25; i++) pushRecent(s, { type: "task", id: `t${i}` });
    const r = readRecent(s);
    expect(r).toHaveLength(20);
    expect(r[0]).toEqual({ type: "task", id: "t24" });
    expect(r[19]).toEqual({ type: "task", id: "t5" });
  });

  it("malformed JSON reads as empty and is replaced by the next push", () => {
    const s = memory("{not json");
    expect(readRecent(s)).toEqual([]);
    pushRecent(s, { type: "list", id: "l1" });
    expect(readRecent(s)).toEqual([{ type: "list", id: "l1" }]);
  });

  it("skips unknown and malformed entries, keeps the valid ones", () => {
    const s = memory(
      JSON.stringify([
        { type: "task", id: "t1" },
        { type: "tag", id: "x" },
        { type: "list" },
        { type: "list", id: 5 },
        "task",
        null,
        { type: "command", id: "app.undo", args: { a: 1 } },
        { type: "list", id: "l1", extra: true },
      ]),
    );
    expect(readRecent(s)).toEqual<RecentItem[]>([
      { type: "task", id: "t1" },
      { type: "command", id: "app.undo", args: { a: 1 } },
      { type: "list", id: "l1" },
    ]);
    expect(readRecent(memory(JSON.stringify({ type: "task", id: "t1" })))).toEqual([]);
  });

  it("a throwing storage leaves push a no-op", () => {
    expect(() => pushRecent(throwing, { type: "task", id: "t1" })).not.toThrow();
    expect(() => pushRecent(undefined, { type: "task", id: "t1" })).not.toThrow();
  });
});
