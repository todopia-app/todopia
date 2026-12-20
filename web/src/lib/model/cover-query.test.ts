import { describe, expect, it } from "vitest";
import { coverQuery, MAX_QUERY_RUNES } from "./cover-query";

const runes = (s: string) => Array.from(s).length;

describe("coverQuery", () => {
  it("is the title, trimmed, with its white space collapsed", () => {
    expect(coverQuery("Go for a walk")).toBe("Go for a walk");
    expect(coverQuery("  Go \t for\n\na   walk \n")).toBe("Go for a walk");
  });

  it("drops links and says nothing for a title that is only one", () => {
    expect(coverQuery("Read https://example.com/a?b=1#c about sea")).toBe("Read about sea");
    expect(coverQuery("see www.example.com/x now")).toBe("see now");
    expect(coverQuery("HTTP://EXAMPLE.COM/A")).toBe("");
    expect(coverQuery("https://example.com\nhttps://example.org")).toBe("");
  });

  it("is empty for an empty, blank or one-character title (the editorial grid shows)", () => {
    for (const t of ["", "   ", "\n", "a", " a ", "я", "🙂"]) expect(coverQuery(t), JSON.stringify(t)).toBe("");
    expect(coverQuery("ab")).toBe("ab");
    expect(coverQuery("🙂🙂")).toBe("🙂🙂");
  });

  it("turns control characters and lone surrogates into spaces (the proxy refuses both)", () => {
    expect(coverQuery("a\u0000b\u0007c\u007fd")).toBe("a b c d");
    expect(coverQuery("sea\ud800shore")).toBe("sea shore");
  });

  it("cuts to the proxy's limit in whole code points, never through a surrogate pair", () => {
    expect(MAX_QUERY_RUNES).toBe(100);
    const word = "x".repeat(MAX_QUERY_RUNES);
    expect(coverQuery(word + "y")).toBe(word);
    const emoji = "🙂".repeat(MAX_QUERY_RUNES + 5);
    const cut = coverQuery(emoji);
    expect(runes(cut)).toBe(MAX_QUERY_RUNES);
    expect(cut).toBe("🙂".repeat(MAX_QUERY_RUNES));
    expect(() => encodeURIComponent(cut)).not.toThrow(); // no lone surrogate
    // The cut may land after a space: the end is trimmed again.
    expect(coverQuery("a".repeat(MAX_QUERY_RUNES - 1) + " b")).toBe("a".repeat(MAX_QUERY_RUNES - 1));
  });

  it("keeps Cyrillic and other scripts whole", () => {
    expect(coverQuery("  пойти   погулять ")).toBe("пойти погулять");
  });
});
