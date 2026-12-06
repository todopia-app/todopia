import { describe, expect, it } from "vitest";
import { markTerms, snippet } from "./highlight";

const words = (text: string, ranges: ReadonlyArray<readonly [number, number]>) => ranges.map(([a, b]) => text.slice(a, b));

describe("markTerms", () => {
  it("marks the words whose normalized form is a term", () => {
    const text = "Buy groceries, then Groceries again";
    const ranges = markTerms(text, ["groceries"]);
    expect(words(text, ranges)).toEqual(["groceries", "Groceries"]);
    expect(ranges).toEqual([
      [4, 13],
      [20, 29],
    ]);
  });

  it("matches whole words only", () => {
    expect(markTerms("grocery store", ["groc"])).toEqual([]);
  });

  it("ranges index the original text with decomposed characters and ё", () => {
    const text = "Café ёлка й x";
    expect(words(text, markTerms(text, ["cafe", "елка", "и"]))).toEqual(["Café", "ёлка", "й"]);
    const precomposed = "Café крем";
    expect(words(precomposed, markTerms(precomposed, ["cafe"]))).toEqual(["Café"]);
  });

  it("splits on punctuation as the index does", () => {
    const text = "e-mail, phone/sms";
    expect(words(text, markTerms(text, ["mail", "sms"]))).toEqual(["mail", "sms"]);
  });

  it("is empty for no terms or no text", () => {
    expect(markTerms("anything", [])).toEqual([]);
    expect(markTerms("", ["a"])).toEqual([]);
  });
});

describe("snippet", () => {
  it("is undefined when nothing matches", () => {
    expect(snippet("nothing to see", ["zebra"])).toBeUndefined();
    expect(snippet("", ["a"])).toBeUndefined();
  });

  it("returns a short text whole, with ranges on the matched words", () => {
    const s = snippet("the quarterly budget review", ["budget"])!;
    expect(s.text).toBe("the quarterly budget review");
    expect(words(s.text, s.ranges)).toEqual(["budget"]);
  });

  it("is at most 90 characters, starts at a word at most 30 before the match, with ellipses", () => {
    const filler = Array.from({ length: 40 }, (_, i) => `word${i}`).join(" ");
    const text = `${filler} needle ${filler}`;
    const s = snippet(text, ["needle"])!;
    expect(s.text.length).toBeLessThanOrEqual(90);
    expect(s.text.startsWith("…")).toBe(true);
    expect(s.text.endsWith("…")).toBe(true);
    expect(words(s.text, s.ranges)).toEqual(["needle"]);
    const at = s.text.indexOf("needle");
    expect(at).toBeLessThanOrEqual(31 + 1); // the ellipsis plus at most 30 characters
    // the first kept word is whole
    expect(s.text.slice(1)).toMatch(/^word\d+ /);
  });

  it("has no leading ellipsis when the match is within the first 30 characters", () => {
    const text = `a needle ${"tail ".repeat(40)}`;
    const s = snippet(text, ["needle"])!;
    expect(s.text.startsWith("a needle")).toBe(true);
    expect(s.text.endsWith("…")).toBe(true);
    expect(s.text.length).toBeLessThanOrEqual(90);
  });

  it("has no trailing ellipsis when the text ends inside the window", () => {
    const text = `${"head ".repeat(30)}needle end`;
    const s = snippet(text, ["needle"])!;
    expect(s.text.endsWith("needle end")).toBe(true);
    expect(s.text.endsWith("…")).toBe(false);
    expect(s.text.startsWith("…")).toBe(true);
  });

  it("marks every matched word inside the window and drops those outside", () => {
    const text = `x needle y ${"pad ".repeat(60)} needle z`;
    const s = snippet(text, ["needle"])!;
    expect(words(s.text, s.ranges)).toEqual(["needle"]);
  });

  it("turns line breaks into spaces without moving the ranges", () => {
    const s = snippet("first line\nsecond needle line", ["needle"])!;
    expect(s.text).toBe("first line second needle line");
    expect(words(s.text, s.ranges)).toEqual(["needle"]);
  });

  it("honours another width", () => {
    const s = snippet(`${"pad ".repeat(30)}needle ${"pad ".repeat(30)}`, ["needle"], 40)!;
    expect(s.text.length).toBeLessThanOrEqual(40);
    expect(words(s.text, s.ranges)).toEqual(["needle"]);
  });

  it("never cuts a surrogate pair at the end", () => {
    const s = snippet(`w match ${"😀".repeat(60)}`, ["match"])!;
    expect(s.text.length).toBeLessThanOrEqual(90);
    expect(s.text.endsWith("…")).toBe(true);
    expect(s.text).not.toMatch(/[\uD800-\uDBFF]…$/u);
    expect(s.text).not.toMatch(/(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u);
  });

  it("never separates a combining mark from its base letter at the end", () => {
    const text = `a match ${"e\u0301".repeat(60)}`;
    const s = snippet(text, ["match"])!;
    expect(s.text.length).toBeLessThanOrEqual(90);
    const body = s.text.slice(0, -1);
    expect(body.endsWith("e")).toBe(false); // a base letter without its mark would have been cut apart
    expect(body.endsWith("\u0301")).toBe(true);
  });

  it("stops scanning once the window is filled", () => {
    const text = `needle ${"x ".repeat(100_000)}`;
    const t = performance.now();
    const s = snippet(text, ["needle"])!;
    expect(performance.now() - t).toBeLessThan(50);
    expect(s.ranges).toEqual([[0, 6]]);
  });
});
