import { describe, expect, it } from "vitest";
import { plainTitle, safeLinkHref } from "./title-links";
import { hasTitleLinks, parseTitleLinks } from "./title-links-parse";

describe("safeLinkHref", () => {
  it("allows http, https, and mailto URLs (case-insensitive)", () => {
    expect(safeLinkHref("https://bymillco.com/")).toBe("https://bymillco.com/");
    expect(safeLinkHref("http://example.com/a?b=1#c")).toBe("http://example.com/a?b=1#c");
    expect(safeLinkHref("HTTPS://EXAMPLE.COM/Path")).toBe("HTTPS://EXAMPLE.COM/Path");
    expect(safeLinkHref("mailto:hello@example.com")).toBe("mailto:hello@example.com");
    expect(safeLinkHref("MAILTO:hi@example.com?subject=Test")).toBe("MAILTO:hi@example.com?subject=Test");
  });

  it("rejects unsafe, internal, relative, malformed, and whitespace-padded schemes", () => {
    for (const bad of [
      "",
      "   ",
      "javascript:alert(1)",
      "JAVASCRIPT:alert(1)",
      "java\tscript:alert(1)",
      " \njavascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "vbscript:msgbox(1)",
      "file:///etc/passwd",
      "att:01900000-0000-7000-8000-000000000001",
      "/relative/path",
      "//protocol-relative.example.com",
      "example.com",
      "http://",
      "https://",
      "mailto:",
      "https://exa mple.com",
      "https://example.com/\u0000bad",
    ]) {
      expect(safeLinkHref(bad), bad).toBeNull();
    }
  });
});

describe("title-links", () => {
  it("returns plain titles unchanged with zero link segments (fast path)", () => {
    for (const raw of [
      "",
      "Buy milk",
      "[WIP] refactor parser",
      "C:\\Users\\dh\\1\\.txt",
      "Math (a + b) = c",
      "Just [brackets] and (parens) apart",
    ]) {
      expect(hasTitleLinks(raw), raw).toBe(false);
      expect(plainTitle(raw), raw).toBe(raw);
      expect(parseTitleLinks(raw), raw).toEqual(raw === "" ? [] : [{ kind: "text", text: raw }]);
    }
  });

  it("parses the TickTick escaped markdown link title", () => {
    const raw = "[Millco — Design Engineer & Product Partner\\. Copenhagen & Remote](https://bymillco.com/)";
    expect(hasTitleLinks(raw)).toBe(true);
    expect(plainTitle(raw)).toBe("Millco — Design Engineer & Product Partner. Copenhagen & Remote");
    expect(parseTitleLinks(raw)).toEqual([
      {
        kind: "link",
        text: "Millco — Design Engineer & Product Partner. Copenhagen & Remote",
        href: "https://bymillco.com/",
      },
    ]);
  });

  it("parses mixed text, multiple markdown links, and mailto links", () => {
    const raw = "Compare [Site A](https://a.example) with [Site B](http://b.example/p) or [email](mailto:hi@a.example)!";
    expect(hasTitleLinks(raw)).toBe(true);
    expect(plainTitle(raw)).toBe("Compare Site A with Site B or email!");
    expect(parseTitleLinks(raw)).toEqual([
      { kind: "text", text: "Compare " },
      { kind: "link", text: "Site A", href: "https://a.example" },
      { kind: "text", text: " with " },
      { kind: "link", text: "Site B", href: "http://b.example/p" },
      { kind: "text", text: " or " },
      { kind: "link", text: "email", href: "mailto:hi@a.example" },
      { kind: "text", text: "!" },
    ]);
  });

  it("handles escaped brackets, punctuation, and backslashes inside labels", () => {
    const raw = "Read [Guide \\[v2\\] \\— A \\\\ B \\*bold\\*](https://example.com/guide)";
    expect(parseTitleLinks(raw)).toEqual([
      { kind: "text", text: "Read " },
      { kind: "link", text: "Guide [v2] \\— A \\ B *bold*", href: "https://example.com/guide" },
    ]);
    expect(plainTitle(raw)).toBe("Read Guide [v2] \\— A \\ B *bold*");
  });

  it("supports balanced parentheses and optional quoted titles in markdown link URLs", () => {
    expect(parseTitleLinks("[Wiki](https://en.wikipedia.org/wiki/Foo_(bar))")).toEqual([
      { kind: "link", text: "Wiki", href: "https://en.wikipedia.org/wiki/Foo_(bar)" },
    ]);
    expect(parseTitleLinks('[Spec](https://example.com/spec "The spec")')).toEqual([
      { kind: "link", text: "Spec", href: "https://example.com/spec" },
    ]);
    expect(parseTitleLinks("[Spec](https://example.com/spec 'Single quoted')")).toEqual([
      { kind: "link", text: "Spec", href: "https://example.com/spec" },
    ]);
    expect(parseTitleLinks("[Angle](<https://example.com/a_(b)>)")).toEqual([
      { kind: "link", text: "Angle", href: "https://example.com/a_(b)" },
    ]);
  });

  it("handles nested brackets before or inside a real markdown link", () => {
    const raw = "[tag] See [Real link](https://example.com)";
    expect(parseTitleLinks(raw)).toEqual([
      { kind: "text", text: "[tag] See " },
      { kind: "link", text: "Real link", href: "https://example.com" },
    ]);
    expect(plainTitle(raw)).toBe("[tag] See Real link");

    expect(parseTitleLinks("[Video [2026] Guide](https://example.com/v)")).toEqual([
      { kind: "link", text: "Video [2026] Guide", href: "https://example.com/v" },
    ]);
    expect(parseTitleLinks("[unclosed [Real](https://example.com)")).toEqual([
      { kind: "text", text: "[unclosed " },
      { kind: "link", text: "Real", href: "https://example.com" },
    ]);
  });

  it("handles Cyrillic, emoji, localhost, ports, query strings, fragments, and trailing backslashes", () => {
    const ru = "Купить [Гантели 55кг](https://www.sportpitt.md/ru/equipment/dumbbells-barbells/hms-stc55-detail?ref=1#top) 🏋️";
    expect(plainTitle(ru)).toBe("Купить Гантели 55кг 🏋️");
    expect(parseTitleLinks(ru)).toEqual([
      { kind: "text", text: "Купить " },
      {
        kind: "link",
        text: "Гантели 55кг",
        href: "https://www.sportpitt.md/ru/equipment/dumbbells-barbells/hms-stc55-detail?ref=1#top",
      },
      { kind: "text", text: " 🏋️" },
    ]);
    expect(parseTitleLinks("Dev http://localhost:5173/app/?a=1")).toEqual([
      { kind: "text", text: "Dev " },
      { kind: "link", text: "http://localhost:5173/app/?a=1", href: "http://localhost:5173/app/?a=1" },
    ]);
    expect(parseTitleLinks('[Quoted "https://example.com/a" end]')).toEqual([
      { kind: "text", text: '[Quoted "' },
      { kind: "link", text: "https://example.com/a", href: "https://example.com/a" },
      { kind: "text", text: '" end]' },
    ]);
    expect(parseTitleLinks("[foo\\\\](https://example.com)")).toEqual([
      { kind: "link", text: "foo\\", href: "https://example.com" },
    ]);
  });

  it("parses bare http(s) URLs and trims trailing sentence punctuation and unbalanced parens", () => {
    expect(parseTitleLinks("Check https://example.com/path.")).toEqual([
      { kind: "text", text: "Check " },
      { kind: "link", text: "https://example.com/path", href: "https://example.com/path" },
      { kind: "text", text: "." },
    ]);
    expect(parseTitleLinks("(see https://en.wikipedia.org/wiki/Foo_(bar), right?)")).toEqual([
      { kind: "text", text: "(see " },
      { kind: "link", text: "https://en.wikipedia.org/wiki/Foo_(bar)", href: "https://en.wikipedia.org/wiki/Foo_(bar)" },
      { kind: "text", text: ", right?)" },
    ]);
    expect(plainTitle("Check https://example.com/path.")).toBe("Check https://example.com/path.");
    expect(hasTitleLinks("Check https://example.com/path.")).toBe(true);
  });

  it("keeps malformed or unsafe markdown links as literal text without false positives", () => {
    for (const raw of [
      "[xss](javascript:alert(1))",
      "[data](data:text/html,hi)",
      "[att](att:01900000-0000-7000-8000-000000000001)",
      "[rel](/local/path)",
      "[empty]()",
      "[spaces](   )",
      "[](https://example.com)",
      "[   ](https://example.com)",
      "[unclosed](https://example.com",
      "[bad space](https://ex ample.com)",
      "![img](https://example.com/a.png)",
    ]) {
      // Note: malformed/unsafe markdown links must NOT become a markdown link;
      // for strings that contain a bare https:// inside unclosed/empty markdown, make sure
      // unsafe schemes never link at all.
      if (!raw.includes("https://example.com")) {
        expect(hasTitleLinks(raw), raw).toBe(false);
        expect(plainTitle(raw), raw).toBe(raw);
      }
    }
    // Specifically verify javascript/data/att never produce any link segment:
    expect(parseTitleLinks("[xss](javascript:alert(1))")).toEqual([
      { kind: "text", text: "[xss](javascript:alert(1))" },
    ]);
    expect(parseTitleLinks("[att](att:123)")).toEqual([{ kind: "text", text: "[att](att:123)" }]);
    // Image syntax ![alt](url) is not turned into a link:
    expect(parseTitleLinks("![pic](https://example.com/a.png)")).toEqual([
      { kind: "text", text: "![pic](https://example.com/a.png)" },
    ]);
    // Empty label [](https://...) stays literal text rather than leaking half-parsed brackets:
    expect(parseTitleLinks("[](https://example.com)")).toEqual([
      { kind: "text", text: "[](https://example.com)" },
    ]);
  });

  it("merges adjacent plain text segments cleanly", () => {
    const raw = "[bad](javascript:alert(1)) and [good](https://example.com)";
    expect(parseTitleLinks(raw)).toEqual([
      { kind: "text", text: "[bad](javascript:alert(1)) and " },
      { kind: "link", text: "good", href: "https://example.com" },
    ]);
  });
});
