import { describe, expect, it } from "vitest";
import type { Mark } from "../domain/types";
import { bookmarksWithin, marksOf, quoteAt } from "./marks";
import { measureOf, opensAt, pageOfShare, sectionAt, shareOf } from "./place";
import { patternOf } from "./search";

describe("a place in the whole book", () => {
  const measure = measureOf([100, 300, 600]);
  it("is a share of it by the sizes of its sections, and the way back", () => {
    expect(shareOf(measure, 0, 0)).toBe(0);
    expect(shareOf(measure, 1, 0.5)).toBeCloseTo(0.25);
    expect(shareOf(measure, 3, 0)).toBe(1);
    expect(sectionAt(measure, 0.25)).toEqual({ s: 1, share: expect.closeTo(0.5) as number });
    expect(sectionAt(measure, 1)).toEqual({ s: 2, share: 1 });
    expect(sectionAt(measure, 0)).toEqual({ s: 0, share: 0 });
  });
  it("is a page of the shelf, and the last page is nobody's by looking", () => {
    expect(pageOfShare(0, 200)).toBe(0);
    expect(pageOfShare(0.5, 200)).toBe(100);
    expect(pageOfShare(1, 200)).toBe(199);
  });
});

describe("a book opens", () => {
  const spot = { s: 4, o: 120, p: 50 };
  it("where it was left, unless its page was turned elsewhere since", () => {
    expect(opensAt({ page: 50, pages: 200, shelf: "now", spot })).toEqual({ s: 4, o: 120 });
    expect(opensAt({ page: 100, pages: 200, shelf: "now", spot })).toEqual({ share: 0.5 });
    expect(opensAt({ page: 0, pages: 200, shelf: "want" })).toEqual({ share: 0 });
  });
  it("finished, where it was last looked at, else from the beginning", () => {
    expect(opensAt({ page: 200, pages: 200, shelf: "done", spot })).toEqual({ s: 4, o: 120 });
    expect(opensAt({ page: 200, pages: 200, shelf: "done" })).toEqual({ share: 0 });
  });
});

describe("marks", () => {
  const mark = (id: string, s: number, o: number, e?: number, at = 0): Mark => ({ id, book: "b", s, o, ...(e !== undefined && { e }), text: id, p: 1, at });
  const all = [mark("late", 2, 5), mark("quote", 1, 10, 20, 1), mark("early", 1, 5), mark("over it", 1, 15, 30, 2), { ...mark("other", 0, 0), book: "x" }];
  it("of a book stand in the order of its pages", () => expect(marksOf(all, "b").map(({ id }) => id)).toEqual(["early", "quote", "over it", "late"]));
  it("a page has the bookmarks that begin on it", () => {
    const on = (s: number, from: number, to: number) => bookmarksWithin(all, { s, o: from }, { s, o: to }).map(({ id }) => id);
    expect(on(1, 0, 6)).toEqual(["early"]);
    expect(on(1, 0, 5)).toEqual([]);
    expect(on(1, 5, 5)).toEqual(["early"]); // a page with nothing but a picture
  });
  it("a press finds the quote under it, the newest one first", () => {
    expect(quoteAt(all, { s: 1, o: 12 })?.id).toBe("quote");
    expect(quoteAt(all, { s: 1, o: 16 })?.id).toBe("over it");
    expect(quoteAt(all, { s: 1, o: 30 })).toBeUndefined();
  });
});

describe("what is typed is found", () => {
  const finds = (query: string, text: string) => patternOf(query)?.exec(text)?.[0];
  it("over a line's end, in capitals, with either ё and either quote", () => {
    expect(finds("white rabbit", "the White\n  Rabbit")).toBe("White\n  Rabbit");
    expect(finds("елка", "Ёлка и ёж")).toBe("Ёлка");
    expect(finds("don't", "I don’t know")).toBe("don’t");
  });
  it("as letters, not as a pattern", () => {
    expect(finds("a.b", "axb a.b")).toBe("a.b");
    expect(finds("(x", "f(x)")).toBe("(x");
  });
  it("from two letters on, or one sign of a script of signs", () => {
    expect(patternOf(" a ")).toBeNull();
    expect(finds("本", "日本語")).toBe("本");
  });
});
