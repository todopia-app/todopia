import { describe, expect, it } from "vitest";
import { findHighlightStart, parseHexColor, readHighlightToken } from "./highlight";

describe("parseHexColor", () => {
  it("normalises 6-digit and 3-digit hex and rgb/rgba strings", () => {
    expect(parseHexColor("#FFE500")).toBe("#ffe500");
    expect(parseHexColor(" #4da6ff ")).toBe("#4da6ff");
    expect(parseHexColor("#f0a")).toBe("#ff00aa");
    expect(parseHexColor("rgb(255, 229, 0)")).toBe("#ffe500");
    expect(parseHexColor("rgba(77, 166, 255, 0.4)")).toBe("#4da6ff");
  });

  it("rejects empty, transparent, malformed, and unsafe values", () => {
    expect(parseHexColor(null)).toBeNull();
    expect(parseHexColor(undefined)).toBeNull();
    expect(parseHexColor("")).toBeNull();
    expect(parseHexColor("yellow")).toBeNull();
    expect(parseHexColor("#12345")).toBeNull();
    expect(parseHexColor("#gggggg")).toBeNull();
    expect(parseHexColor("rgba(255, 229, 0, 0)")).toBeNull();
    expect(parseHexColor("rgb(256, 0, 0)")).toBeNull();
    expect(parseHexColor("#ffe500; background: red")).toBeNull();
    expect(parseHexColor("url(javascript:alert(1))")).toBeNull();
  });
});

describe("readHighlightToken", () => {
  it("reads default and coloured ==...== tokens", () => {
    expect(readHighlightToken("==important== rest")).toEqual({ raw: "==important==", text: "important", color: null });
    expect(readHighlightToken("==x==")).toEqual({ raw: "==x==", text: "x", color: null });
    expect(readHighlightToken("=={#ffe500}Антон Гладков==\nnext")).toEqual({
      raw: "=={#ffe500}Антон Гладков==",
      text: "Антон Гладков",
      color: "#ffe500",
    });
    expect(readHighlightToken("=={#4DA6FF}blue==")).toEqual({ raw: "=={#4DA6FF}blue==", text: "blue", color: "#4da6ff" });
  });

  it("reads legacy TickTick-imported **{#rrggbb}...** tokens", () => {
    expect(readHighlightToken("**{#ffe500}Антон Гладков**")).toEqual({
      raw: "**{#ffe500}Антон Гладков**",
      text: "Антон Гладков",
      color: "#ffe500",
    });
    expect(readHighlightToken("**{#FF6B81}a** and **{#4da6ff}b**")).toEqual({
      raw: "**{#FF6B81}a**",
      text: "a",
      color: "#ff6b81",
    });
  });

  it("preserves nested inline syntax, code spans, and escapes inside highlights", () => {
    expect(readHighlightToken("==**bold** and *italic*==")).toEqual({
      raw: "==**bold** and *italic*==",
      text: "**bold** and *italic*",
      color: null,
    });
    expect(readHighlightToken("==use `a==b` here==")).toEqual({
      raw: "==use `a==b` here==",
      text: "use `a==b` here",
      color: null,
    });
    expect(readHighlightToken("==a\\==b==")).toEqual({
      raw: "==a\\==b==",
      text: "a\\==b",
      color: null,
    });
  });

  it("rejects non-highlights, whitespace-padded ==, multiline spans, and plain bold", () => {
    expect(readHighlightToken("== spaced ==")).toBeUndefined();
    expect(readHighlightToken("==trailing ==")).toBeUndefined();
    expect(readHighlightToken("== leading==")).toBeUndefined();
    expect(readHighlightToken("===triple===")).toBeUndefined();
    expect(readHighlightToken("====")).toBeUndefined();
    expect(readHighlightToken("==unclosed")).toBeUndefined();
    expect(readHighlightToken("==multi\nline==")).toBeUndefined();
    expect(readHighlightToken("**plain bold**")).toBeUndefined();
    expect(readHighlightToken("**{#xyz123}bad hex**")).toBeUndefined();
    expect(readHighlightToken("**{#ffe500}**")).toBeUndefined();
  });
});

describe("findHighlightStart", () => {
  it("finds the earliest highlight or legacy bold-hex marker", () => {
    expect(findHighlightStart("plain text")).toBe(-1);
    expect(findHighlightStart("hello ==world==")).toBe(6);
    expect(findHighlightStart("• **{#ffe500}Author**")).toBe(2);
    expect(findHighlightStart("**{#ffe500}a** then ==b==")).toBe(0);
    expect(findHighlightStart("==a== then **{#ffe500}b**")).toBe(0);
  });
});
