import type { TiptapEditorHTMLElement } from "@tiptap/core";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { userEvent } from "vitest/browser";
import { AttachmentKind } from "../../../core/pb/todopia/sync/v1/entities_pb";
import { attachmentRefs, markdownFor } from "../../../model/attachment";
import { fakePort } from "../../../../../test/attachments-port";
import { attachment } from "../../../../../test/sync-fixtures";
import { loadAttachments } from "../attachments-chunk";
import { createMarkdownEditor, type MarkdownEditor } from "../markdown";
import { loadTables } from "../tables-chunk";
import type { AttachmentsPort } from "./port";

// The reference round trip (M5d spec §4.2, A4, A39; Review Focus 4): a description holding references
// reads into the attachment nodes and `getMarkdown()` writes it back byte for byte, with attachments on,
// off or without a port at all; editing other text keeps every `att:` target and `?w=` as it was.

const A = "01937c1e-8b2a-7f00-9c1d-3e4f5a6b7c8d";
const B = "01937c1f-0000-7000-8000-000000000001";
const C = "01937c20-0000-7000-8000-000000000002";

const CORPUS: Record<string, string> = {
  blocks: `Here is the bug:\n\n![Screenshot 2026-11-18 at 10.04.png](att:${A})\n\n[Voice note · 0:42](att:${B})\n\n[invoice-2026-11.pdf](att:${C})`,
  sized: `![s.png](att:${A}?w=33)\n\nAfter.`,
  "inline image and link": `See ![tiny.png](att:${A}) and [the file](att:${B}) here, **bold** after.`,
  "escaped names": [
    markdownFor({ id: A, name: '*draft* a`b` a&amp;b <x> 😀 "q" ](', kind: AttachmentKind.IMAGE }),
    markdownFor({ id: B, name: "[x] back\\slash_.pdf", kind: AttachmentKind.FILE }),
  ].join("\n\n"),
  "foreign spelling": `![a*b* c](att:${A})\n\n[x &amp; y](att:${B} "Title")\n\n![odd](att:${C}?x=1)`,
  "att: in code": `Code \`![x](att:${A})\` inline.\n\n\`\`\`\n[y](att:${B})\n\`\`\``,
  "list and quote": `- ![in list](att:${A})\n- [file](att:${B})\n\n> ![quoted](att:${C})`,
  "two lines one paragraph": `![a](att:${A})\n![b](att:${B})`,
  "not a reference": "[upper](att:01937C1E-8B2A-7F00-9C1D-3E4F5A6B7C8D) and [short](att:1234)",
};

beforeAll(async () => {
  await loadTables();
  await loadAttachments();
});

const mounted: MarkdownEditor[] = [];
const hosts: HTMLElement[] = [];

afterEach(() => {
  for (const ed of mounted.splice(0)) ed.destroy();
  for (const el of hosts.splice(0)) el.remove();
});

function mount(markdown: string, attachments?: AttachmentsPort) {
  const el = document.createElement("div");
  document.body.append(el);
  hosts.push(el);
  const ed = createMarkdownEditor(el, { markdown, placeholder: "Description", onUpdate: () => {}, onBlur: () => {}, attachments });
  mounted.push(ed);
  return { ed, el };
}

/** The TipTap editor mounted in `el`. */
const tiptap = (el: HTMLElement) => (el.querySelector(".ProseMirror") as TiptapEditorHTMLElement).editor!;

const rows = [attachment(A, { kind: AttachmentKind.IMAGE }), attachment(B, { kind: AttachmentKind.AUDIO, durationMs: 42_000 }), attachment(C)];

describe("round trip", () => {
  for (const [name, md] of Object.entries(CORPUS)) {
    it(`${name}: on, off and without a port`, () => {
      expect(mount(md, fakePort({ rows })).ed.getMarkdown()).toBe(md);
      expect(mount(md, fakePort({ rows, enabled: false })).ed.getMarkdown()).toBe(md);
      expect(mount(md).ed.getMarkdown()).toBe(md);
      const { ed } = mount("");
      ed.setMarkdown(md);
      expect(ed.getMarkdown()).toBe(md);
    });
  }

  it("reads blocks, inline chips and links into their nodes", () => {
    const { el } = mount(`${CORPUS.blocks}\n\n${CORPUS["inline image and link"]}\n\n[plain](att:1234)`, fakePort({ rows }));
    expect(el.querySelectorAll(".att-image").length).toBe(1);
    expect(el.querySelectorAll(".att-file").length).toBe(2);
    expect(el.querySelectorAll(".att-chip").length).toBe(2);
    // An `att:` link that is no reference stays a link, with its target (`Link` allows the scheme).
    expect(el.querySelector("a")?.getAttribute("href")).toBe("att:1234");
  });

  it("editing other text keeps every reference and size byte for byte (Review Focus 4)", async () => {
    const md = `Intro.\n\n${CORPUS.sized}\n\n${CORPUS["inline image and link"]}`;
    const { ed, el } = mount(md, fakePort({ rows, enabled: false }));
    ed.focus();
    tiptap(el).commands.setTextSelection(1 + "Intro".length);
    await userEvent.keyboard(" more");
    expect(ed.dirty).toBe(true);
    expect(ed.getMarkdown()).toBe(md.replace("Intro.", "Intro more."));
    expect(attachmentRefs(ed.getMarkdown())).toEqual([A, B]);
  });
});
