import { Marked } from "marked";
import { describe, expect, it } from "vitest";
import { AttachmentKind } from "../../../core/pb/todopia/sync/v1/entities_pb";
import { markdownFor } from "../../../model/attachment";
import { readRef, withWidth } from "./markdown";

// The reference grammar of the attachment nodes (M5d spec §4.2, A4, A39) and the names `markdownFor`
// writes (Task 8 ruling): every odd name reads back through CommonMark (marked, the editor's parser)
// and through `readRef` as itself, in one reference with the same target (Review Focus 5).

const ID = "01937c1e-8b2a-7f00-9c1d-3e4f5a6b7c8d";

const NAMES = [
  "*draft*.pdf",
  "a`b`.png",
  "a&amp;b.pdf",
  "<x>.txt",
  "😀 holiday 🏖.jpg",
  `"quoted" and 'single'.png`,
  "](att:evil).pdf",
  "a ] b [c] (d).png",
  "back\\slash_name_.zip",
  "~strike~ & <b>bold</b>.txt",
];

/** The HTML text marked writes, as text. */
const text = (html: string) => html.replace(/&(amp|lt|gt|quot|#39);/g, (_, e: string) => ({ amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'" })[e]!);

describe("markdownFor names round-trip through CommonMark", () => {
  const marked = new Marked();
  for (const name of NAMES) {
    it(`image ${JSON.stringify(name)}`, () => {
      const md = markdownFor({ id: ID, name, kind: AttachmentKind.IMAGE });
      expect(marked.parseInline(md)).toMatch(new RegExp(`^<img src="att:${ID}" alt="[^"]*">$`));
      // The description reads as inline content like link text (CommonMark); marked's `alt` writer
      // keeps an entity as one, so the text is checked in the link form.
      const m = /^<a href="([^"]*)">([\s\S]*)<\/a>$/.exec(marked.parseInline(md.slice(1)) as string);
      expect(m?.[1]).toBe(`att:${ID}`);
      expect(text(m![2]!)).toBe(name);
      expect(readRef(md)).toEqual({ src: md, image: true, id: ID, width: null, name });
    });
    it(`file ${JSON.stringify(name)}`, () => {
      const md = markdownFor({ id: ID, name, kind: AttachmentKind.FILE });
      const html = marked.parseInline(md) as string;
      const m = /^<a href="([^"]*)">([\s\S]*)<\/a>$/.exec(html);
      expect(m?.[1]).toBe(`att:${ID}`);
      expect(text(m![2]!)).toBe(name);
      expect(readRef(md)).toEqual({ src: md, image: false, id: ID, width: null, name });
    });
  }
});

describe("readRef", () => {
  it("reads the size, ignores what else follows the id, and takes a title", () => {
    expect(readRef(`![s.png](att:${ID}?w=33) tail`)).toEqual({ src: `![s.png](att:${ID}?w=33)`, image: true, id: ID, width: 33, name: "s.png" });
    expect(readRef(`![s.png](att:${ID}?w=7)`)?.width).toBeNull();
    expect(readRef(`[a](att:${ID} "Title")`)?.src).toBe(`[a](att:${ID} "Title")`);
    expect(readRef(`[a [nested] b](att:${ID})`)?.name).toBe("a [nested] b");
  });

  it("is no reference: upper case, a short id, another scheme, an escaped bracket", () => {
    expect(readRef(`[a](att:${ID.toUpperCase()})`)).toBeUndefined();
    expect(readRef("[a](att:1234)")).toBeUndefined();
    expect(readRef("[a](https://example.com)")).toBeUndefined();
    expect(readRef(`\\[a](att:${ID})`)).toBeUndefined();
  });
});

describe("withWidth", () => {
  it("sets, replaces and removes ?w= and keeps the rest of the reference", () => {
    expect(withWidth(`![a](att:${ID})`, 50)).toBe(`![a](att:${ID}?w=50)`);
    expect(withWidth(`![a](att:${ID}?w=50)`, 33)).toBe(`![a](att:${ID}?w=33)`);
    expect(withWidth(`![a](att:${ID}?w=50 "t")`, null)).toBe(`![a](att:${ID} "t")`);
  });
});
