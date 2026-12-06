import { describe, expect, it } from "vitest";
import { createSidebarView } from "./sidebar-view.svelte";

/** An in-memory `Storage` (the parts the view uses). */
function memoryStorage(initial: Record<string, string> = {}): Storage & { data: Map<string, string> } {
  const data = new Map(Object.entries(initial));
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

const throwing = (): Storage =>
  new Proxy({} as Storage, {
    get() {
      throw new Error("blocked");
    },
  });

const stored = (s: ReturnType<typeof memoryStorage>) => JSON.parse(s.data.get("tp.sidebar") ?? "null");

describe("createSidebarView", () => {
  it("starts with the defaults without storage, with blocked storage and with garbage", () => {
    for (const storage of [null, throwing(), memoryStorage({ "tp.sidebar": "{garbage" })]) {
      const v = createSidebarView(storage);
      expect(v.groupBy).toBe("list");
      expect(v.hideScheduled).toBe(true);
      expect(v.isCollapsed("anything")).toBe(false);
      expect(v.targetListId).toBeUndefined();
      expect(v.targetPriority).toBe(0);
      expect(v.doneOpen.size).toBe(0);
    }
  });

  it("works when every write throws", () => {
    const s = memoryStorage();
    s.setItem = () => {
      throw new Error("quota");
    };
    const v = createSidebarView(s);
    v.setGroupBy("priority");
    v.toggleCollapsed("a");
    expect(v.groupBy).toBe("priority");
    expect(v.isCollapsed("a")).toBe(true);
  });

  it("reads tp.sidebar once at start", () => {
    const s = memoryStorage({ "tp.sidebar": JSON.stringify({ groupBy: "priority", collapsed: ["a", "p2"] }) });
    const v = createSidebarView(s);
    expect(v.groupBy).toBe("priority");
    expect(v.isCollapsed("a")).toBe(true);
    expect(v.isCollapsed("p2")).toBe(true);
    expect(v.isCollapsed("b")).toBe(false);
    s.setItem("tp.sidebar", JSON.stringify({ groupBy: "list", collapsed: [] }));
    expect(v.groupBy).toBe("priority");
  });

  it("persists groupBy and collapsed on change", () => {
    const s = memoryStorage();
    const v = createSidebarView(s);
    v.setGroupBy("priority");
    expect(stored(s)).toEqual({ groupBy: "priority", collapsed: [], hideScheduled: true, width: 320, hidden: false });
    v.toggleCollapsed("a");
    v.toggleCollapsed("p1");
    expect(stored(s)).toMatchObject({ groupBy: "priority", collapsed: ["a", "p1"] });
    v.toggleCollapsed("a");
    expect(v.isCollapsed("a")).toBe(false);
    expect(stored(s).collapsed).toEqual(["p1"]);
    v.toggleCollapsed("b");
    v.expand("b");
    v.expand("never-collapsed");
    expect(stored(s).collapsed).toEqual(["p1"]);
    expect(createSidebarView(s).isCollapsed("p1")).toBe(true);
  });

  it("persists hideScheduled on change, reads it back, and writes nothing for the same value", () => {
    const s = memoryStorage();
    const v = createSidebarView(s);
    v.setHideScheduled(true);
    expect(s.data.size).toBe(0);
    v.setHideScheduled(false);
    expect(v.hideScheduled).toBe(false);
    expect(stored(s)).toEqual({ groupBy: "list", collapsed: [], hideScheduled: false, width: 320, hidden: false });
    expect(createSidebarView(s).hideScheduled).toBe(false);
    v.toggleCollapsed("a"); // the other fields keep writing it
    expect(stored(s).hideScheduled).toBe(false);
    v.setHideScheduled(true);
    expect(createSidebarView(s).hideScheduled).toBe(true);
  });

  it("does not write when nothing changed", () => {
    const s = memoryStorage();
    const v = createSidebarView(s);
    v.setGroupBy("list");
    v.expand("x");
    v.prune(new Set());
    expect(s.data.size).toBe(0);
  });

  it("prune drops a vanished list id but keeps the priority groups", () => {
    const s = memoryStorage({ "tp.sidebar": JSON.stringify({ groupBy: "list", collapsed: ["gone", "live", "p0", "p3"] }) });
    const v = createSidebarView(s);
    v.doneOpen.add("gone");
    v.doneOpen.add("live");
    v.prune(new Set(["live"]));
    expect([...v.collapsed].sort()).toEqual(["live", "p0", "p3"]);
    expect([...v.doneOpen]).toEqual(["live"]);
    expect(stored(s).collapsed.sort()).toEqual(["live", "p0", "p3"]);
  });

  it("prune keeps live task ids and the tag group keys, so collapsed branches survive a reload", () => {
    const keys = ["l-live", "t-live", "t-gone", "t:g1", "t:none", "p2"];
    const s = memoryStorage({ "tp.sidebar": JSON.stringify({ groupBy: "list", collapsed: keys }) });
    const v = createSidebarView(s);
    v.prune(new Set(["l-live", "t-live"])); // the caller passes live list AND task ids
    expect([...v.collapsed]).toEqual(["l-live", "t-live", "t:g1", "t:none", "p2"]);
    expect(stored(s).collapsed).toEqual(["l-live", "t-live", "t:g1", "t:none", "p2"]);
  });

  it("toggleCollapsed keeps at most 500 keys in memory, dropping the oldest", () => {
    const s = memoryStorage();
    const v = createSidebarView(s);
    for (let i = 0; i < 501; i++) v.toggleCollapsed(`k${i}`);
    expect(v.collapsed.size).toBe(500);
    expect(v.isCollapsed("k0")).toBe(false);
    expect(v.isCollapsed("k1")).toBe(true);
    expect(v.isCollapsed("k500")).toBe(true);
    expect(stored(s).collapsed).toHaveLength(500);
  });

  it("foldCollapsed folds or opens a batch in one write, keeps other keys, and caps to 500 keeping newest", () => {
    const s = memoryStorage({ "tp.sidebar": JSON.stringify({ groupBy: "list", collapsed: ["w", "p1", "parent"] }) });
    const v = createSidebarView(s);
    const writes = () => s.data.get("tp.sidebar");
    v.foldCollapsed(["parent", "inbox", "w"], true);
    expect([...v.collapsed]).toEqual(["p1", "parent", "inbox", "w"]);
    expect(stored(s).collapsed).toEqual(["p1", "parent", "inbox", "w"]);
    const afterFold = writes();
    // Same order and members: no-op.
    v.foldCollapsed(["parent", "inbox", "w"], true);
    expect(writes()).toBe(afterFold);

    v.foldCollapsed(["parent", "inbox", "w"], false);
    expect([...v.collapsed]).toEqual(["p1"]);
    expect(stored(s).collapsed).toEqual(["p1"]);

    // Exceeding MAX_COLLAPSED drops the oldest, keeping the groups at the end.
    const many = Array.from({ length: 500 }, (_, i) => `t${i}`);
    v.foldCollapsed([...many, "inbox", "w"], true);
    expect(v.collapsed.size).toBe(500);
    expect([...v.collapsed].slice(-2)).toEqual(["inbox", "w"]);
    expect(stored(s).collapsed.slice(-2)).toEqual(["inbox", "w"]);
  });

  it("setTarget keeps the tag unless one is given; null means No tags", () => {
    const v = createSidebarView(null);
    expect(v.targetTagId).toBeNull();
    v.setTarget(undefined, undefined, "g1");
    expect(v.targetTagId).toBe("g1");
    v.setTarget("l1", 2);
    expect(v.targetTagId).toBe("g1");
    v.setTarget("l1", undefined, null);
    expect(v.targetTagId).toBeNull();
  });

  it("setTarget sets the list and keeps the priority unless one is given", () => {
    const v = createSidebarView(null);
    v.setTarget(undefined, 3);
    expect(v.targetListId).toBeUndefined();
    expect(v.targetPriority).toBe(3);
    v.setGroupBy("priority");
    v.setTarget("l1");
    expect(v.targetListId).toBe("l1");
    expect(v.targetPriority).toBe(3);
    v.setTarget("l2", 1);
    expect(v.targetListId).toBe("l2");
    expect(v.targetPriority).toBe(1);
  });

  it("width and hidden: read at start, clamped, persisted on change, no write when nothing changed", () => {
    const s = memoryStorage({ "tp.sidebar": JSON.stringify({ width: 9999, hidden: true }) });
    const v = createSidebarView(s);
    expect(v.width).toBe(560);
    expect(v.hidden).toBe(true);
    v.setWidth(560);
    v.setHidden(true);
    expect(s.data.get("tp.sidebar")).toBe(JSON.stringify({ width: 9999, hidden: true }));
    v.setWidth(Number.NaN);
    expect(v.width).toBe(560);
    v.setWidth(333.4);
    v.setHidden(false);
    expect(v.width).toBe(333);
    expect(stored(s)).toEqual({ groupBy: "list", collapsed: [], hideScheduled: true, width: 333, hidden: false });
    expect(createSidebarView(s).width).toBe(333);
    expect(createSidebarView(s).hidden).toBe(false);
    v.setWidth(1);
    expect(v.width).toBe(240);
  });

  it("width and hidden default to 320 and shown without storage, with blocked storage and with garbage", () => {
    for (const storage of [null, throwing(), memoryStorage({ "tp.sidebar": '{"width":"x","hidden":"yes"}' })]) {
      const v = createSidebarView(storage);
      expect(v.width).toBe(320);
      expect(v.hidden).toBe(false);
    }
  });

  it("doneOpen toggles per list and is never persisted", () => {
    const s = memoryStorage();
    const v = createSidebarView(s);
    v.toggleDone("l1");
    expect(v.doneOpen.has("l1")).toBe(true);
    expect(v.isDoneOpen("l1")).toBe(true);
    v.toggleCollapsed("l1");
    expect(JSON.stringify(stored(s))).not.toContain("done");
    expect(stored(s)).toEqual({ groupBy: "list", collapsed: ["l1"], hideScheduled: true, width: 320, hidden: false });
    v.toggleDone("l1");
    expect(v.doneOpen.has("l1")).toBe(false);
    expect(createSidebarView(s).doneOpen.size).toBe(0);
  });
});
