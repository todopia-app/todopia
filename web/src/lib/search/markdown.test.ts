import { describe, expect, it } from "vitest";
import { inlineText, plainText } from "./markdown";

describe("plainText", () => {
  it("returns plain text unchanged", () => {
    expect(plainText("buy milk")).toBe("buy milk");
    expect(plainText("")).toBe("");
  });

  it("drops heading markers", () => {
    expect(plainText("# Title\n\n### Sub")).toBe("Title Sub");
  });

  it("drops list, task-list and quote markers", () => {
    expect(plainText("- one\n* two\n+ three")).toBe("one two three");
    expect(plainText("1. first\n2) second")).toBe("first second");
    expect(plainText("- [ ] open\n- [x] done")).toBe("open done");
    expect(plainText("> quoted\n>> deeper")).toBe("quoted deeper");
    expect(plainText("  - nested")).toBe("nested");
  });

  it("keeps link text without the URL", () => {
    expect(plainText("see [the docs](https://example.com/a?b=1) now")).toBe("see the docs now");
    expect(plainText("[t](https://x.y \"title\")")).toBe("t");
  });

  it("drops att: targets and keeps the names of attachments (M5d A34)", () => {
    const id = "01937c1e-8b2a-7f00-9c1d-3e4f5a6b7c8d";
    expect(plainText(`![Screenshot 10.04.png](att:${id})`)).toBe("Screenshot 10.04.png");
    expect(plainText(`![Screenshot.png](att:${id}?w=50)\n\n[invoice-2026-11.pdf](att:${id})`)).toBe("Screenshot.png invoice-2026-11.pdf");
    expect(plainText(`see [the log](att:${id}) now`)).toBe("see the log now");
    expect(plainText(`![a \\] b \\[c\\] (d).png](att:${id})`)).toBe("a ] b [c] (d).png");
  });

  it("keeps image alt text without the URL", () => {
    expect(plainText("![a cat](cat.png) here")).toBe("a cat here");
  });

  it("drops emphasis markers", () => {
    expect(plainText("**bold** and *it* and __b__ and _i_ and ~~gone~~")).toBe("bold and it and b and i and gone");
    expect(plainText("***both***")).toBe("both");
  });

  it("drops highlight markers (plain, TickTick hex, and legacy imported bold hex)", () => {
    expect(plainText("==important== and =={#ffe500}Антон Гладков==")).toBe("important and Антон Гладков");
    expect(plainText("**{#ffe500}Антон Гладков** and **{#4da6ff}note**")).toBe("Антон Гладков and note");
    expect(plainText("==**bold highlight**== and **==nested==**")).toBe("bold highlight and nested");
    expect(plainText("a == b == c")).toBe("a == b == c");
    expect(plainText("`==code==` and \\==escaped\\==")).toBe("==code== and ==escaped==");
  });

  it("keeps intraword underscores and arithmetic stars", () => {
    expect(plainText("snake_case_name")).toBe("snake_case_name");
    expect(plainText("привет_мир_тест")).toBe("привет_мир_тест");
    expect(plainText("слово *жирно* и _курсив_")).toBe("слово жирно и курсив");
    expect(plainText("2*3*4")).toBe("2*3*4");
  });

  it("keeps code text and drops the markers", () => {
    expect(plainText("run `make check` now")).toBe("run make check now");
    expect(plainText("```ts\nconst a = 1;\n```")).toBe("const a = 1;");
    expect(plainText("~~~\n# not a heading\n~~~")).toBe("# not a heading");
  });

  it("does not apply emphasis inside code", () => {
    expect(plainText("`a*b*c` and `*x*`")).toBe("a*b*c and *x*");
  });

  it("keeps HTML-like text as text", () => {
    expect(plainText("use <div> and <b>x</b>")).toBe("use <div> and <b>x</b>");
  });

  it("unescapes backslash-escaped punctuation", () => {
    expect(plainText("\\*not emphasis\\*")).toBe("*not emphasis*");
  });

  it("drops horizontal rules", () => {
    expect(plainText("a\n\n---\n\nb")).toBe("a b");
  });

  it("collapses whitespace", () => {
    expect(plainText("a  \n\n\n b\t\tc  ")).toBe("a b c");
  });

  // The editor (@tiptap/markdown, widgets/editor/escape.ts) stores & < > as entities and a
  // leading space or tab as a numeric one; they must not become index terms (amp, lt, 32).
  describe("HTML entities written by the editor", () => {
    it("decodes &amp; &lt; &gt;", () => {
      expect(plainText("a &amp; b")).toBe("a & b");
      expect(plainText("x &lt; y &gt; z")).toBe("x < y > z");
    });

    it("decodes a numeric leading space or tab (escape.ts) and collapses it", () => {
      expect(plainText("&#32;indented")).toBe("indented");
      expect(plainText("&#9;tabbed")).toBe("tabbed");
      expect(plainText("line one\n&#32;&#32;line two")).toBe("line one line two");
    });

    it("decodes quotes, hex references and astral code points", () => {
      expect(plainText("&quot;q&quot; &#39;s&#39; &apos;t&apos;")).toBe("\"q\" 's' 't'");
      expect(plainText("&#x41;&#X42;")).toBe("AB");
      expect(plainText("&#128512; ok")).toBe("\u{1F600} ok");
    });

    it("decodes once: &amp;lt; is the text &lt;", () => {
      expect(plainText("&amp;lt; and &amp;amp;")).toBe("&lt; and &amp;");
    });

    it("leaves unknown or invalid references as text", () => {
      expect(plainText("&foo; &#0; &#xD800; &#99999999; AT&T")).toBe("&foo; &#0; &#xD800; &#99999999; AT&T");
    });

    it("decodes inside code and after markup is gone", () => {
      expect(plainText("**a &amp; b** and `x &lt; y`")).toBe("a & b and x < y");
      expect(plainText("[R&amp;D](https://x.y)")).toBe("R&D");
    });
  });
});

describe("inlineText", () => {
  it("reads one line as `plainText` does, its spaces kept and its pictures gone", () => {
    expect(inlineText(" see [the docs](https://example.com) and *this* ")).toBe(" see the docs and this ");
    expect(inlineText("a \\* b `*c*` &lt;d&gt;")).toBe("a * b *c* <d>");
    expect(inlineText("![photo.png](att:01937c1e-8b2a-7f00-9c1d-3e4f5a6b7c8d)")).toBe("");
  });
});
