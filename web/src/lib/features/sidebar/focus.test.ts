import { describe, expect, it } from "vitest";
import { focusTarget } from "./focus";

// Row ids are the sidebar row keys (`model/sidebar` `Row.key`): `l:<id>`, `t:<id>`, `d:<listId>`,
// `g:p<n>`, `draft`, `new-list`.

describe("focusTarget", () => {
  it("stays on the row that is still there (it moved between sections)", () => {
    expect(focusTarget(["t:a", "t:b", "t:c"], ["t:a", "t:c", "t:b"], "t:b")).toBe("t:b");
  });

  it("is the next surviving row after a removed one", () => {
    expect(focusTarget(["t:a", "t:b", "t:c"], ["t:a", "t:c"], "t:b")).toBe("t:c");
    expect(focusTarget(["t:a", "t:b", "t:c", "t:d"], ["t:a", "t:d"], "t:b")).toBe("t:d"); // several went at once
  });

  it("is the previous surviving row when the removed one was last", () => {
    expect(focusTarget(["t:a", "t:b", "t:c"], ["t:a", "t:b"], "t:c")).toBe("t:b");
    expect(focusTarget(["t:a", "t:b", "t:c"], ["t:a"], "t:b")).toBe("t:a");
  });

  it("moves a task's focus to another task, never to a list header, a toggle or the new-list row", () => {
    const prev = ["l:inbox", "t:a", "t:b", "d:inbox", "l:work", "t:c", "new-list"];
    expect(focusTarget(prev, ["l:inbox", "t:a", "d:inbox", "l:work", "t:c", "new-list"], "t:b")).toBe("t:c");
    expect(focusTarget(prev, ["l:inbox", "t:a", "t:b", "d:inbox", "l:work", "new-list"], "t:c")).toBe("t:b");
    expect(focusTarget(["l:inbox", "t:a", "d:inbox", "new-list"], ["l:inbox", "d:inbox", "new-list"], "t:a")).toBeUndefined();
  });

  it("moves a list's focus to another list", () => {
    const prev = ["l:inbox", "t:a", "l:work", "t:b", "l:home", "new-list"];
    expect(focusTarget(prev, ["l:inbox", "t:a", "l:home", "new-list"], "l:work")).toBe("l:home");
    expect(focusTarget(["l:inbox", "t:a", "l:work", "new-list"], ["l:inbox", "t:a", "new-list"], "l:work")).toBe("l:inbox");
  });

  it("considers every row for a key without a kind (the draft)", () => {
    expect(focusTarget(["l:inbox", "draft", "new-list"], ["l:inbox", "new-list"], "draft")).toBe("new-list");
  });

  it("is undefined when no row survives (the search field gets focus, A30)", () => {
    expect(focusTarget(["t:a"], [], "t:a")).toBeUndefined();
  });

  it("is undefined for a row the previous render did not have", () => {
    expect(focusTarget(["t:a"], ["t:a"], "t:zzz")).toBeUndefined();
  });

  it("stays linear on a large list", () => {
    const ids = Array.from({ length: 100_000 }, (_, i) => `t:${i}`);
    const t = performance.now();
    expect(focusTarget(ids, ids.filter((id) => id !== "t:50000"), "t:50000")).toBe("t:50001");
    expect(performance.now() - t).toBeLessThan(200);
  });
});
