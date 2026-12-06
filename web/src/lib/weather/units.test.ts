import { describe, expect, it } from "vitest";
import { formatTemp, resolveUnit } from "./units";

describe("resolveUnit", () => {
  it.each([
    ["en-US", "f"],
    ["en-LR", "f"],
    ["my-MM", "f"],
    ["es-BS", "f"],
    ["en-KY", "f"],
    ["ru-RU", "c"],
    ["en-GB", "c"],
    ["en", "c"],
    ["not a tag", "c"],
  ] as const)("auto for %s is %s", (locale, unit) => {
    expect(resolveUnit("auto", locale)).toBe(unit);
  });

  it("an explicit choice wins over the locale", () => {
    expect(resolveUnit("c", "en-US")).toBe("c");
    expect(resolveUnit("f", "ru-RU")).toBe("f");
  });
});

describe("formatTemp", () => {
  it("rounds and shows no unit letter", () => {
    expect(formatTemp(11.6, "c")).toBe("12°");
    expect(formatTemp(20, "f")).toBe("68°");
    expect(formatTemp(-3.2, "c")).toBe("-3°");
  });
  it("never shows a negative zero", () => {
    expect(formatTemp(-0.4, "c")).toBe("0°");
    expect(formatTemp(-17.9, "f")).toBe("0°");
  });
});
