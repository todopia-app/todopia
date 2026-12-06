import { describe, expect, it } from "vitest";
import { COARSE_TREE_LEVELS, DEEP_STEP, TREE_STEP, WIDE_LEVELS, listIndent, listInset, taskIndent, taskInset, treeOffset } from "./tree-indent";

describe("tree indent", () => {
  it("takes the full step for the first levels, the deep step below them", () => {
    expect(treeOffset(0)).toBe(0);
    expect(treeOffset(WIDE_LEVELS)).toBe(WIDE_LEVELS * TREE_STEP);
    expect(treeOffset(WIDE_LEVELS + 2)).toBe(WIDE_LEVELS * TREE_STEP + 2 * DEEP_STEP);
    expect(treeOffset(-1)).toBe(0);
  });

  it("keeps the tenth level's indent well inside the 320 px sidebar", () => {
    expect(treeOffset(9)).toBeLessThanOrEqual(220);
  });

  it("puts a list's tasks one level in: a task at depth d + 1 is offset like a list at depth d", () => {
    for (let d = 1; d <= 10; d++) {
      expect(listIndent(d).replace("var(--space-1)", "B")).toBe(taskIndent(d + 1).replace("var(--tree-task-base, 34px)", "B"));
    }
    expect(taskIndent(1)).toBe("var(--space-2)");
  });

  it("is a plain offset up to COARSE_TREE_LEVELS; deeper, the full offset unless the coarse switch caps it there", () => {
    for (let d = 1; d <= COARSE_TREE_LEVELS; d++) expect(listIndent(d)).toBe(`calc(var(--space-1) + ${treeOffset(d - 1)}px)`);
    const cap = treeOffset(COARSE_TREE_LEVELS - 1);
    for (let d = COARSE_TREE_LEVELS + 1; d <= 10; d++) {
      expect(listIndent(d)).toBe(`calc(var(--space-1) + max(${cap}px, ${treeOffset(d - 1)}px * var(--tree-deep-indent, 1)))`);
    }
  });

  it("starts a row's pill at its indent less the room before its content, never left of the row", () => {
    for (let d = 1; d <= 10; d++) expect(`calc(var(--space-1) + ${listInset(d)})`).toBe(listIndent(d));
    expect(taskInset(3)).toBe(`max(0px, ${taskIndent(3)} - (var(--space-4)))`);
    expect(taskInset(3, true)).toBe(`max(0px, ${taskIndent(3)} - (var(--chevron-pull, 1.625rem) + var(--space-3)))`);
  });
});
