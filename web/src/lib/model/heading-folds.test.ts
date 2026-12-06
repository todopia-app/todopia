import { describe, expect, it } from "vitest";
import { MAX_FOLDED_TASKS, parseHeadingFolds, serializeHeadingFolds, withHeadingFolds, type HeadingFoldMap } from "./heading-fold-store";
import { foldKeys, hiddenBlocks } from "./heading-folds";

describe("foldKeys", () => {
  it("names a heading by level, text and how many equal headings come before it", () => {
    expect(
      foldKeys([
        { level: 1, text: "Plan" },
        { level: 2, text: "Notes" },
        { level: 3, text: "Notes" },
        { level: 2, text: "Notes" },
      ]),
    ).toEqual(["1|0|Plan", "2|0|Notes", "3|0|Notes", "2|1|Notes"]);
  });

  it("keeps a heading's key when text is added above it, and changes it when the heading is renamed", () => {
    const before = foldKeys([{ level: 2, text: "Steps" }]);
    expect(foldKeys([{ level: 1, text: "New" }, { level: 2, text: "Steps" }])[1]).toBe(before[0]);
    expect(foldKeys([{ level: 2, text: "Steps!" }])[0]).not.toBe(before[0]);
  });
});

describe("hiddenBlocks", () => {
  // Blocks: H1 · p · H2 · p · H3 · p · H2 · p · H1 · p
  const levels = [1, 0, 2, 0, 3, 0, 2, 0, 1, 0];
  const fold = (...i: number[]) => levels.map((_, j) => i.includes(j));

  it("hides nothing without folds", () => {
    expect(hiddenBlocks(levels, fold())).toEqual(levels.map(() => false));
  });

  it("a folded heading hides up to the next heading of its level or higher", () => {
    expect(hiddenBlocks(levels, fold(2))).toEqual([false, false, false, true, true, true, false, false, false, false]);
    expect(hiddenBlocks(levels, fold(0))).toEqual([false, true, true, true, true, true, true, true, false, false]);
    expect(hiddenBlocks(levels, fold(8))).toEqual([false, false, false, false, false, false, false, false, false, true]);
  });

  it("a folded heading inside a folded section stays hidden, and its fold holds once the outer one opens", () => {
    expect(hiddenBlocks(levels, fold(0, 4))).toEqual(hiddenBlocks(levels, fold(0)));
    expect(hiddenBlocks(levels, fold(4))).toEqual([false, false, false, false, false, true, false, false, false, false]);
  });

  it("a folded heading with nothing under it hides nothing", () => {
    expect(hiddenBlocks([2, 2, 0], [true, false, false])).toEqual([false, false, false]);
  });
});

describe("stored folds", () => {
  it("round-trips and reads anything malformed as no folds", () => {
    const m: HeadingFoldMap = new Map([
      ["t1", ["2|0|Steps"]],
      ["t2", ["1|0|Plan", "3|1|x"]],
    ]);
    expect(parseHeadingFolds(serializeHeadingFolds(m))).toEqual(m);
    for (const raw of [null, "", "{", "{}", "[1]", '[["t1", "x"]]', '[[1, ["a"]]]']) expect(parseHeadingFolds(raw).size).toBe(0);
    expect(parseHeadingFolds('[["t1", ["a", 2]], ["t2", []]]')).toEqual(new Map([["t1", ["a"]]]));
  });

  it("a task with no folds is dropped, the latest change goes last, and the oldest tasks go past the cap", () => {
    let m: HeadingFoldMap = new Map();
    m = withHeadingFolds(m, "a", ["k"]);
    m = withHeadingFolds(m, "b", ["k"]);
    m = withHeadingFolds(m, "a", ["k2"]);
    expect([...m.keys()]).toEqual(["b", "a"]);
    expect(withHeadingFolds(m, "a", []).has("a")).toBe(false);
    for (let i = 0; i < MAX_FOLDED_TASKS; i++) m = withHeadingFolds(m, `t${i}`, ["k"]);
    expect(m.size).toBe(MAX_FOLDED_TASKS);
    expect(m.has("b")).toBe(false);
    expect(m.has(`t${MAX_FOLDED_TASKS - 1}`)).toBe(true);
  });
});
