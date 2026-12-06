import { describe, expect, it } from "vitest";
import { normalize } from "./normalize";

describe("normalize", () => {
  it("lower-cases", () => {
    expect(normalize("Inbox")).toBe("inbox");
    expect(normalize("ÅLAND")).toBe("aland");
  });

  it("treats ё as е and й as и", () => {
    expect(normalize("Ёлка")).toBe("елка");
    expect(normalize("йод")).toBe("иод");
    expect(normalize("Йога Ёж")).toBe("иога еж");
  });

  it("strips Latin accents", () => {
    expect(normalize("Café crème")).toBe("cafe creme");
    expect(normalize("naïve Zoë Ñandú")).toBe("naive zoe nandu");
  });

  it("is the same for composed and decomposed input", () => {
    expect(normalize("é")).toBe(normalize("é"));
  });

  it("keeps digits, punctuation and spaces", () => {
    expect(normalize("3 days: view!")).toBe("3 days: view!");
    expect(normalize("")).toBe("");
  });
});
