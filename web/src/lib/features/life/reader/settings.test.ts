import { describe, expect, it } from "vitest";
import { defaults, isDark, paperOf, readSettings, repair, stepped, writeSettings } from "./settings";
import { sentencesOf } from "./voice.svelte";

const LAPTOP = { phone: false, still: false };
const base = defaults(LAPTOP);

describe("the reader's settings", () => {
  it("are kept on the device", () => {
    const kept = new Map<string, string>();
    const storage = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) };
    expect(readSettings(storage, LAPTOP)).toEqual(base);
    writeSettings(storage, { ...base, size: 30, theme: "sepia" });
    expect(readSettings(storage, LAPTOP)).toEqual({ ...base, size: 30, theme: "sepia" });
  });
  it("survive a storage that is blocked or holds nonsense", () => {
    const blocked = { getItem: () => { throw new Error("no"); }, setItem: () => { throw new Error("no"); } };
    expect(readSettings(blocked, LAPTOP)).toEqual(base);
    expect(() => writeSettings(blocked, base)).not.toThrow();
    expect(readSettings({ getItem: () => "{", setItem() {} }, LAPTOP)).toEqual(base);
  });
  it("are repaired field by field", () => {
    expect(repair({ size: 900, line: "wide", theme: "pink", font: "lora", paper: "red", ink: "#112233", justify: 1, unknown: 2 }, base)).toEqual({ ...base, size: 44, font: "lora", ink: "#112233" });
    expect(repair({ size: NaN }, base)).toEqual(base);
  });
  it("do not move by themselves for somebody who wants stillness", () => expect(defaults({ phone: true, still: true }).turn).toBe("none"));
  it("go in steps, not past their ends", () => {
    expect(stepped("line", 1.6, 1)).toBe(1.7);
    expect(stepped("line", 2.4, 1)).toBe(2.4);
    expect(stepped("margin", 24, -1)).toBe(16);
    expect(stepped("size", 12, -1)).toBe(12);
  });
  it("the paper follows the app, the chosen theme or the person's own colours", () => {
    expect(paperOf(base, "dark").dark).toBe(true);
    expect(paperOf({ ...base, theme: "light" }, "dark").dark).toBe(false);
    expect(paperOf({ ...base, theme: "own", paper: "#101010", ink: "#eeeeee" }, "light")).toEqual({ paper: "#101010", ink: "#eeeeee", dark: true });
    expect(isDark("#f6eddb")).toBe(false);
  });
});

describe("sentences for the voice", () => {
  const said = (text: string, lang = "en") => sentencesOf(text, lang).map((one) => one.text);
  it("are the text's own, and a heading is one", () => {
    expect(said("CHAPTER I\nIt rained. She laughed!\n* * *\nThen?")).toEqual(["CHAPTER I", "It rained.", "She laughed!", "Then?"]);
  });
  it("know where they stand", () => {
    const text = "One.  Two\nthree.";
    for (const { text: sentence, from, to } of sentencesOf(text, "en")) expect(text.slice(from, to)).toBe(sentence);
  });
  it("are cut when a voice could fall silent in them, and nothing is lost", () => {
    const long = `${"and on, ".repeat(100)}end.`;
    const parts = said(long);
    expect(parts.length).toBeGreaterThan(2);
    expect(Math.max(...parts.map(({ length }) => length))).toBeLessThanOrEqual(280);
    expect(parts.join(" ")).toBe(long);
  });
  it("do not mind a language nobody knows", () => expect(said("Hello.", "x!")).toEqual(["Hello."]));
});
