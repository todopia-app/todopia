import { describe, expect, it } from "vitest";
import { composite, contrastRatio, parseOklch, readTheme } from "./contrast";

const white = parseOklch("oklch(1 0 0)");
const black = parseOklch("oklch(0 0 0)");

describe("parseOklch", () => {
  it("parses white and black", () => {
    for (const c of ["r", "g", "b"] as const) {
      expect(white[c]).toBeCloseTo(1, 3);
      expect(black[c]).toBeCloseTo(0, 3);
    }
    expect(white.a).toBe(1);
  });

  it("parses the alpha form", () => {
    expect(parseOklch("oklch(0 0 0 / 0.5)").a).toBe(0.5);
    expect(parseOklch("oklch(0.3 0.01 75 / 0.03)").a).toBeCloseTo(0.03, 5);
  });

  it("throws on anything that is not oklch", () => {
    expect(() => parseOklch("#ffffff")).toThrow();
    expect(() => parseOklch("rgb(0 0 0)")).toThrow();
    expect(() => parseOklch("oklch(1 0)")).toThrow();
  });
});

describe("contrastRatio", () => {
  it("is 21 for white on black, in either order", () => {
    expect(contrastRatio(white, black)).toBeCloseTo(21, 1);
    expect(contrastRatio(black, white)).toBeCloseTo(21, 1);
  });

  it("is 1 for identical colours", () => {
    expect(contrastRatio(white, white)).toBeCloseTo(1, 5);
  });

  it("composites an alpha foreground over the background first", () => {
    const half = parseOklch("oklch(0 0 0 / 0.5)");
    const mixed = composite(half, white);
    expect(mixed.a).toBe(1);
    expect(mixed.r).toBeCloseTo(0.5, 3);
    const ratio = contrastRatio(half, white);
    expect(ratio).toBeGreaterThan(3);
    expect(ratio).toBeLessThan(5);
  });
});

describe("readTheme of a catalog theme (themes spec)", () => {
  const css = `:root { --a: oklch(1 0 0); --b: var(--a); }
:root[data-theme="dark"] { --a: oklch(0 0 0); }
:root[data-theme="paper"] { --a: oklch(0.9 0.02 85); }`;
  it("reads `light` as :root alone", () => {
    expect(readTheme(css, "light")).toEqual({ "--a": "oklch(1 0 0)", "--b": "oklch(1 0 0)" });
  });
  it("reads any other id as its block over :root, references resolved", () => {
    expect(readTheme(css, "paper")).toEqual({ "--a": "oklch(0.9 0.02 85)", "--b": "oklch(0.9 0.02 85)" });
    expect(readTheme(css, "dark")["--b"]).toBe("oklch(0 0 0)");
  });
});
