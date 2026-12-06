import { describe, expect, it } from "vitest";
import { normalizeCode } from "./code";

describe("normalizeCode", () => {
  it("keeps six digits", () => expect(normalizeCode("123456")).toBe("123456"));
  it("accepts a paste with a space", () => expect(normalizeCode("123 456")).toBe("123456"));
  it("drops separators and surrounding whitespace", () => expect(normalizeCode(" 123-456\n")).toBe("123456"));
  it("cuts after six digits and ignores letters", () => expect(normalizeCode("12a34567890")).toBe("123456"));
  it("is empty for no digits", () => expect(normalizeCode("abc")).toBe(""));
});
