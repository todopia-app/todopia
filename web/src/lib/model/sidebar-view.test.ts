import { describe, expect, it } from "vitest";
import {
  MAX_COLLAPSED,
  SIDEBAR_DEFAULT_WIDTH,
  SIDEBAR_MAX_WIDTH,
  SIDEBAR_MIN_WIDTH,
  SIDEBAR_VIEW_KEY,
  clampSidebarWidth,
  parseSidebarView,
  pruneCollapsed,
  serializeSidebarView,
  subtasksKey,
} from "./sidebar-view";

const defaults = { groupBy: "list" as const, collapsed: [] as string[], hideScheduled: true, width: 320, hidden: false };

describe("parseSidebarView", () => {
  it("uses the storage key tp.sidebar", () => {
    expect(SIDEBAR_VIEW_KEY).toBe("tp.sidebar");
  });

  it("returns defaults for null and unparsable input", () => {
    expect(parseSidebarView(null)).toEqual(defaults);
    expect(parseSidebarView("{")).toEqual(defaults);
    expect(parseSidebarView("null")).toEqual(defaults);
    expect(parseSidebarView("[]")).toEqual(defaults);
    expect(parseSidebarView('"list"')).toEqual(defaults);
  });

  it("falls back per field", () => {
    expect(parseSidebarView('{"groupBy":"date"}')).toEqual(defaults);
    expect(parseSidebarView('{"collapsed":"x"}')).toEqual(defaults);
    expect(parseSidebarView('{"groupBy":"priority","collapsed":"x"}')).toEqual({ ...defaults, groupBy: "priority" });
    expect(parseSidebarView('{"groupBy":"date","collapsed":["a"]}')).toEqual({ ...defaults, collapsed: ["a"] });
  });

  it("reads the width clamped and rounded, and hidden only when it is true; garbage falls back", () => {
    expect(SIDEBAR_DEFAULT_WIDTH).toBe(320);
    expect(parseSidebarView('{"width":400}').width).toBe(400);
    expect(parseSidebarView('{"width":400.6}').width).toBe(401);
    expect(parseSidebarView('{"width":10}').width).toBe(SIDEBAR_MIN_WIDTH);
    expect(parseSidebarView('{"width":9999}').width).toBe(SIDEBAR_MAX_WIDTH);
    for (const w of ['"wide"', "null", "[]", "{}", "true"]) expect(parseSidebarView(`{"width":${w}}`).width).toBe(320);
    expect(parseSidebarView('{"hidden":true}').hidden).toBe(true);
    for (const h of ['"true"', "1", "null", "false"]) expect(parseSidebarView(`{"hidden":${h}}`).hidden).toBe(false);
  });

  it("clampSidebarWidth: a whole number in range, the default for NaN and infinity", () => {
    expect(clampSidebarWidth(300.4)).toBe(300);
    expect(clampSidebarWidth(-5)).toBe(240);
    expect(clampSidebarWidth(Infinity)).toBe(320);
    expect(clampSidebarWidth(NaN)).toBe(320);
  });

  it("reads the three groupings", () => {
    for (const g of ["list", "priority", "tag"]) expect(parseSidebarView(JSON.stringify({ groupBy: g })).groupBy).toBe(g);
  });

  it("keeps ids it cannot check (tasks and tags may not be loaded yet) and every collapse key kind", () => {
    const collapsed = ["0190a000-0000-7000-8000-000000000001", "p3", "t:0190a000-0000-7000-8000-000000000002", "t:none"];
    expect(parseSidebarView(JSON.stringify({ groupBy: "tag", collapsed }))).toEqual({ ...defaults, groupBy: "tag", collapsed });
  });

  it("keeps at most 500 collapsed keys, dropping the oldest (the first stored)", () => {
    expect(MAX_COLLAPSED).toBe(500);
    const many = Array.from({ length: 600 }, (_, i) => `k${i}`);
    const read = parseSidebarView(JSON.stringify({ collapsed: many }));
    expect(read.collapsed).toHaveLength(500);
    expect(read.collapsed[0]).toBe("k100");
    expect(read.collapsed.at(-1)).toBe("k599");
    const written = JSON.parse(serializeSidebarView({ ...defaults, collapsed: many })) as { collapsed: string[] };
    expect(written.collapsed).toEqual(many.slice(100));
    expect(JSON.parse(serializeSidebarView({ ...defaults, collapsed: ["a", "b"] }))).toEqual({ ...defaults, collapsed: ["a", "b"] });
  });

  it("keeps only string members of collapsed, without duplicates", () => {
    expect(parseSidebarView('{"collapsed":["a",1,null,"b","a"]}')).toEqual({ ...defaults, collapsed: ["a", "b"] });
  });

  it("round trips", () => {
    const v = { groupBy: "priority" as const, collapsed: ["l1", "p2"], hideScheduled: false, width: 411, hidden: true };
    expect(parseSidebarView(serializeSidebarView(v))).toEqual(v);
  });

  it("hides scheduled tasks unless the stored value says false (a view stored before the field existed has none)", () => {
    expect(parseSidebarView('{"groupBy":"tag"}').hideScheduled).toBe(true);
    expect(parseSidebarView('{"hideScheduled":false}').hideScheduled).toBe(false);
    expect(parseSidebarView('{"hideScheduled":true}').hideScheduled).toBe(true);
    for (const bad of ['"no"', "0", "null", "[]"]) expect(parseSidebarView(`{"hideScheduled":${bad}}`).hideScheduled).toBe(true);
  });
});

describe("pruneCollapsed", () => {
  it("drops unknown ids and keeps the priority groups", () => {
    expect(pruneCollapsed(["a", "gone", "p2", "p0", "p3", "p1", "goals"], new Set(["a", "b"]))).toEqual(["a", "p2", "p0", "p3", "p1", "goals"]);
  });

  it("keeps tag group keys, which are not list ids", () => {
    expect(pruneCollapsed(["t:g1", "t:none", "gone"], new Set())).toEqual(["t:g1", "t:none"]);
  });

  it("keeps the editor's folded subtask list of a live task, apart from the task's own branch", () => {
    expect(pruneCollapsed([subtasksKey("a"), "a", subtasksKey("gone")], new Set(["a"]))).toEqual([subtasksKey("a"), "a"]);
    expect(pruneCollapsed([subtasksKey("a")], new Set(["a"]))).toEqual([subtasksKey("a")]);
    expect(subtasksKey("a")).not.toBe("a");
  });

  it("drops lookalikes of group keys", () => {
    expect(pruneCollapsed(["p4", "p", "P2"], new Set())).toEqual([]);
  });
});
