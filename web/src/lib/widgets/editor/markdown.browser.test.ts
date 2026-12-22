import type { TiptapEditorHTMLElement } from "@tiptap/core";
import { undoDepth } from "@tiptap/pm/history";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { isApplePlatform } from "../../commands";
import { createMarkdownEditor, type MarkdownEditor } from "./markdown";
import type { SlashMenu, SlashState } from "./slash";
import { loadTables } from "./tables-chunk";

// The TipTap gate (spec M2c §9.1): every corpus file parses and serialises back to itself, or — for
// the cases in NORMALISING, each with its reason — to a normal form that loads as the same document
// and is a fixed point after one round. Corpus files end with a newline (editor convention); the
// document is the text before it.

const files = import.meta.glob<string>("./corpus/*.md", { query: "?raw", import: "default", eager: true });
const corpus = Object.entries(files)
  .map(([path, text]) => ({ name: path.slice("./corpus/".length), md: text.replace(/\n$/, "") }))
  .sort((a, b) => a.name.localeCompare(b.name));

/** Cases whose source is not the serialiser's canonical form; the value says what is normalised. */
const NORMALISING: Record<string, string> = {
  "escapes-after-break.md":
    "a backslash hard break is written as two trailing spaces and `>` as `&gt;` (trailing spaces cannot live in a corpus file: .editorconfig trims them)",
  "hard-breaks.md": "a backslash hard break is written as two trailing spaces",
  "links.md": "an autolink <url> is written as [url](url)",
  "table-ragged.md":
    "a table from elsewhere (no outer pipes, one-dash delimiters, ragged rows) is written in the canonical form: outer pipes, `---` delimiters, every row as wide as the header (a short row padded with empty cells, a long one cut)",
  "task-lists.md":
    "task and plain items at one level are separate lists (taskList / bulletList), written with a blank line between them",
};

// The table chunk is loaded before any editor here, so every editor has the table schema (the
// loading paths are in `tables-loading.browser.test.ts`).
beforeAll(async () => {
  await loadTables();
});

const mounted: MarkdownEditor[] = [];
const hosts: HTMLElement[] = [];

function mount(markdown = "", over: Partial<Parameters<typeof createMarkdownEditor>[1]> = {}) {
  const el = document.createElement("div");
  document.body.append(el);
  hosts.push(el);
  const ed = createMarkdownEditor(el, {
    markdown,
    placeholder: "Description",
    onUpdate: () => {},
    onBlur: () => {},
    ...over,
  });
  mounted.push(ed);
  return { ed, el };
}

/** The undo steps of the field mounted in `el`, read from TipTap's own back-reference on its DOM. */
const undoSteps = (el: HTMLElement) => undoDepth((el.querySelector(".ProseMirror") as TiptapEditorHTMLElement).editor!.state);

afterEach(() => {
  for (const ed of mounted.splice(0)) ed.destroy();
  for (const el of hosts.splice(0)) el.remove();
});

/** The document `md` loads as, as the editor renders it. */
function rendered(md: string): string {
  return mount(md).el.innerHTML;
}

/** One round trip through a fresh editor. */
function rt(md: string): string {
  const { ed } = mount();
  ed.setMarkdown(md);
  return ed.getMarkdown();
}

/**
 * The corpus concatenated (a blank line between documents; a normalising case in its normal form)
 * and repeated to at least `bytes`.
 */
function generated(bytes: number): string {
  const all = corpus.map((c) => (c.name in NORMALISING ? rt(c.md) : c.md));
  const parts: string[] = [];
  let size = 0;
  for (let i = 0; size < bytes; i++) {
    const part = all[i % all.length]!;
    parts.push(part);
    size += part.length + 2;
  }
  return parts.join("\n\n");
}

describe("markdown round trip", () => {
  it("has the gate's corpus", () => {
    expect(corpus.map((c) => c.name)).toEqual([
      "blockquote.md",
      "code-block.md",
      "emphasis.md",
      "escapes-after-break.md",
      "escapes.md",
      "hard-breaks.md",
      "headings.md",
      "highlight.md",
      "links.md",
      "lists.md",
      "rule.md",
      "table-align.md",
      "table-context.md",
      "table-empty-cells.md",
      "table-inline.md",
      "table-ragged.md",
      "tables.md",
      "task-lists.md",
    ]);
  });

  for (const { name, md } of corpus) {
    if (name in NORMALISING) {
      it(`${name} normalises to the same document and a fixed point (${NORMALISING[name]})`, () => {
        const once = rt(md);
        expect(once).not.toBe(md);
        expect(rendered(once)).toBe(rendered(md));
        expect(rt(once)).toBe(once);
      });
    } else {
      it(`${name} round-trips unchanged`, () => {
        expect(rt(md)).toBe(md);
      });
    }
  }

  it("a generated 50 KB document round-trips unchanged", () => {
    const md = generated(50 * 1024);
    expect(md.length).toBeGreaterThanOrEqual(50 * 1024);
    expect(rt(md)).toBe(md);
  });

  it("the constructor's markdown and setMarkdown load the same document", () => {
    for (const { md } of corpus) expect(mount(md).ed.getMarkdown()).toBe(rt(md));
  });
});

describe("createMarkdownEditor", () => {
  it("dirty stays false until a user edit", async () => {
    const onUpdate = vi.fn();
    const { ed, el } = mount("- [ ] One\n- [x] Two", { onUpdate });
    expect(ed.dirty).toBe(false);
    ed.setMarkdown("# Replaced\n\nText.");
    expect(ed.dirty).toBe(false);
    expect(onUpdate).not.toHaveBeenCalled();

    ed.focus();
    await expect.poll(() => el.contains(document.activeElement)).toBe(true);
    await userEvent.keyboard("x");
    expect(ed.dirty).toBe(true);
    expect(onUpdate).toHaveBeenCalled();

    ed.setMarkdown("Reloaded.");
    expect(ed.dirty).toBe(false);
    expect(ed.getMarkdown()).toBe("Reloaded.");
  });

  it("writes a hard break in a heading as a space, so the heading stays one heading", async () => {
    const { ed, el } = mount("# Title");
    ed.focus();
    await expect.poll(() => el.contains(document.activeElement)).toBe(true);
    // The caret after "Title" (ProseMirror follows the DOM selection).
    const text = el.querySelector("h1")!.firstChild!;
    document.getSelection()!.collapse(text, text.textContent!.length);
    await userEvent.keyboard("{Shift>}{Enter}{/Shift}more");
    expect(el.querySelector("h1 br")).not.toBeNull();
    expect(ed.getMarkdown()).toBe("# Title more");
    expect(rt(ed.getMarkdown())).toBe("# Title more");
  });

  it("calls onBlur when the field loses focus", async () => {
    const onBlur = vi.fn();
    const { ed, el } = mount("Text.", { onBlur });
    ed.focus();
    await expect.poll(() => el.contains(document.activeElement)).toBe(true);
    (document.activeElement as HTMLElement).blur();
    await expect.poll(() => onBlur.mock.calls.length).toBe(1);
  });

  it("setMarkdown clears the undo history, so ⌘Z cannot bring back the replaced text", async () => {
    const { ed, el } = mount("Old");
    ed.focus();
    await expect.poll(() => el.contains(document.activeElement)).toBe(true);
    // The caret at the end of the document: a new paragraph there touches the document's end.
    const text = el.querySelector("p")!.firstChild!;
    document.getSelection()!.collapse(text, text.textContent!.length);
    await userEvent.keyboard("x{Enter}more{Enter}{Enter}");
    expect(ed.getMarkdown()).not.toBe("Old");
    expect(undoSteps(el)).toBeGreaterThan(0);
    ed.setMarkdown("Remote");
    expect(undoSteps(el)).toBe(0);
    ed.focus();
    const mod = isApplePlatform() ? "Meta" : "Control";
    for (let i = 0; i < 4; i++) await userEvent.keyboard(`{${mod}>}z{/${mod}}`);
    expect(ed.getMarkdown()).toBe("Remote");
    // The history works again for what is typed after the replacement.
    await userEvent.keyboard("y");
    expect(ed.getMarkdown()).not.toBe("Remote");
    await userEvent.keyboard(`{${mod}>}z{/${mod}}`);
    expect(ed.getMarkdown()).toBe("Remote");
  });

  it("focus() takes the focus at once: no frame in which typed keys are lost", () => {
    const { ed, el } = mount("Text.");
    ed.focus();
    // TipTap's `commands.focus()` focuses in the next animation frame in Chromium: keys typed before it went to `<body>`.
    expect(el.contains(document.activeElement)).toBe(true);
    expect(ed.hasFocus()).toBe(true);
  });

  it("hasFocus follows the field's focus", async () => {
    const { ed, el } = mount("Text.");
    expect(ed.hasFocus()).toBe(false);
    ed.focus();
    await expect.poll(() => el.contains(document.activeElement)).toBe(true);
    expect(ed.hasFocus()).toBe(true);
  });

  it("reduces pasted HTML to the schema: images and unknown markup are dropped", async () => {
    const { ed, el } = mount("");
    ed.focus();
    await expect.poll(() => el.contains(document.activeElement)).toBe(true);
    const data = new DataTransfer();
    data.setData(
      "text/html",
      '<h1>Title</h1><p>One <img src="data:image/gif;base64,R0lGODlhAQABAAAAACw="> <u>two</u> <span style="color:red">three</span></p><ul><li>item</li></ul>',
    );
    data.setData("text/plain", "Title One two three item");
    const pm = el.querySelector(".ProseMirror")!;
    pm.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    expect(el.querySelector("img")).toBeNull();
    expect(ed.getMarkdown()).toBe("# Title\n\nOne two three\n\n- item");
  });

  it("a description of 10 KB is put into the page once, whole", () => {
    const seen = new MutationObserver(() => {});
    seen.observe(document.body, { subtree: true, childList: true });
    const { el } = mount(generated(10 * 1024));
    let put = 0;
    for (const r of seen.takeRecords()) for (const n of r.addedNodes) if (n instanceof Element) put += 1 + n.querySelectorAll("*").length;
    seen.disconnect();
    const there = 1 + el.querySelectorAll("*").length;
    expect(there).toBeGreaterThan(100);
    expect(put).toBeLessThanOrEqual(4.3 * there); // 3.3: the editor puts a node in, then its content
  });
});

describe("ordered list empty items", () => {
  it("ArrowDown from an item into a loaded trailing empty item lands in it and stays there", async () => {
    const md = "1. one\n2. two\n3. three\n4. four\n5. ";
    const { ed, el } = mount(md);
    const pm = (el.querySelector(".ProseMirror") as TiptapEditorHTMLElement).editor!;

    ed.focus();
    await expect.poll(() => el.contains(document.activeElement)).toBe(true);
    const fourth = el.querySelectorAll("ol > li")[3]!.querySelector("p")!.firstChild!;
    document.getSelection()!.collapse(fourth, fourth.textContent!.length);
    await expect.poll(() => pm.state.selection.$from.parent.textContent).toBe("four");

    await userEvent.keyboard("{ArrowDown}");
    await expect.poll(() => pm.state.selection.$from.parent.textContent, { timeout: 500 }).toBe("");
    await userEvent.keyboard("five");
    expect(ed.getMarkdown()).toBe("1. one\n2. two\n3. three\n4. four\n5. five");
  });

  it("loads empty and nested-only ordered list items with valid leading paragraphs", () => {
    for (const md of ["1. a\n2. ", "1. a\n2. \n3. c", "1. \n2. b", "1. a\n   1. ", "1. \n   1. sub", "1. \n   - sub"]) {
      const { ed, el } = mount(md);
      const pm = (el.querySelector(".ProseMirror") as TiptapEditorHTMLElement).editor!;
      expect(() => pm.state.doc.check(), md).not.toThrow();
      for (const li of el.querySelectorAll("li")) {
        expect(li.firstElementChild?.tagName, md).toBe("P");
      }
      if (!md.includes("\n   ")) expect(ed.getMarkdown(), md).toBe(md);
    }
  });
});

/** A `/` menu that keeps what the plugin shows, so a test can pick an item by id. */
function fakeMenu() {
  let state: SlashState | null = null;
  const menu: SlashMenu = { show: (s) => (state = s), hide: () => (state = null), keydown: () => false };
  return {
    menu,
    ids: () => state?.items.map((b) => b.id) ?? [],
    choose(id: string) {
      const b = state?.items.find((i) => i.id === id);
      if (!b) throw new Error(`no ${id} in the / menu (${this.ids().join(", ")})`);
      state!.choose(b);
    },
  };
}

/** A focused editor with the caret at the end of its first text block's text, and its `/` menu. */
async function editing(markdown: string) {
  const slash = fakeMenu();
  const m = mount(markdown, { slash: slash.menu });
  m.ed.focus();
  await expect.poll(() => m.el.contains(document.activeElement)).toBe(true);
  return { ...m, slash };
}

/** Puts the caret at the end of the text of the cell at (row, column) of the first table. */
function caretInCell(el: HTMLElement, row: number, column: number) {
  const cell = el.querySelectorAll("tr")[row]!.children[column]!;
  const p = cell.querySelector("p")!;
  document.getSelection()!.collapse(p, p.childNodes.length);
}

describe("GFM tables", () => {
  it("/table inserts a 3 × 3 table with a header row, the caret in its first header cell", async () => {
    const { ed, el, slash } = await editing("");
    await userEvent.keyboard("/tab");
    expect(slash.ids()).toEqual(["table"]);
    slash.choose("table");
    expect(el.querySelectorAll("tr").length).toBe(3);
    expect(el.querySelectorAll("th").length).toBe(3);
    await userEvent.keyboard("Name");
    expect(ed.getMarkdown()).toBe("| Name | | |\n| --- | --- | --- |\n| | | |\n| | | |");
  });

  it("Tab and Shift+Tab move between cells (selecting the cell's text); Tab in the last cell adds a row", async () => {
    const { ed, el } = await editing("| a | b |\n| --- | --- |\n| 1 | 2 |");
    caretInCell(el, 0, 0);
    await userEvent.keyboard("{Tab}B{Tab}one{Shift>}{Tab}{/Shift}C");
    expect(ed.getMarkdown()).toBe("| a | C |\n| --- | --- |\n| one | 2 |");
    caretInCell(el, 1, 1);
    await userEvent.keyboard("{Tab}new");
    expect(ed.getMarkdown()).toBe("| a | C |\n| --- | --- |\n| one | 2 |\n| new | |");
  });

  it("Enter moves to the cell below; in the last row it adds a row", async () => {
    const { ed, el } = await editing("| a | b |\n| --- | --- |\n| 1 | 2 |");
    caretInCell(el, 0, 1);
    await userEvent.keyboard("{Enter}x{Enter}y");
    expect(ed.getMarkdown()).toBe("| a | b |\n| --- | --- |\n| 1 | 2x |\n| | y |");
  });

  it("inside a table the / menu adds and deletes rows and columns", async () => {
    const { ed, el, slash } = await editing("| a | b |\n| --- | :---: |\n| 1 | 2 |");
    caretInCell(el, 1, 0);
    await userEvent.keyboard(" /");
    expect(slash.ids()).toEqual(["row-above", "row-below", "col-left", "col-right", "row-delete", "col-delete", "table-delete"]);
    slash.choose("row-below");
    expect(ed.getMarkdown()).toBe("| a | b |\n| --- | :---: |\n| 1 | 2 |\n| | |");
    await userEvent.keyboard("/");
    slash.choose("col-right");
    expect(ed.getMarkdown()).toBe("| a | | b |\n| --- | --- | :---: |\n| 1 | | 2 |\n| | | |");
    // An added column takes the caret (as an added row does); the caret's column and row go.
    await userEvent.keyboard("/");
    slash.choose("col-delete");
    expect(ed.getMarkdown()).toBe("| a | b |\n| --- | :---: |\n| 1 | 2 |\n| | |");
    caretInCell(el, 1, 1);
    await userEvent.keyboard(" /");
    slash.choose("row-delete");
    expect(ed.getMarkdown()).toBe("| a | b |\n| --- | :---: |\n| | |");
    await userEvent.keyboard("/");
    slash.choose("table-delete");
    expect(el.querySelector("table")).toBeNull();
    expect(ed.getMarkdown()).toBe("");
  });

  it("deleting the header row makes the next row the header", async () => {
    const { ed, el, slash } = await editing("| a | b |\n| --- | --- |\n| 1 | 2 |\n| 3 | 4 |");
    caretInCell(el, 0, 0);
    await userEvent.keyboard(" /");
    slash.choose("row-delete");
    expect(el.querySelectorAll("th").length).toBe(2);
    expect(ed.getMarkdown()).toBe("| 1 | 2 |\n| --- | --- |\n| 3 | 4 |");
  });

  it("deleting the only body row or column of a table deletes the table", async () => {
    const { ed, el, slash } = await editing("Text.\n\n| a |\n| --- |");
    caretInCell(el, 0, 0);
    await userEvent.keyboard(" /");
    slash.choose("col-delete");
    expect(ed.getMarkdown()).toBe("Text.");
  });

  it("the block types are not offered inside a cell, and a table not inside a table", async () => {
    const { el, slash } = await editing("| a |\n| --- |\n| 1 |");
    caretInCell(el, 1, 0);
    await userEvent.keyboard(" /");
    expect(slash.ids()).not.toContain("h1");
    expect(slash.ids()).not.toContain("table");
  });

  it("a table in a list item and in a quote loads as the same document after a round", () => {
    for (const md of ["- item\n\n  | a |\n  | --- |\n  | 1 |", "> Quote.\n>\n> | a |\n> | --- |\n> | 1 |"]) {
      const once = rt(md);
      expect(rendered(once)).toBe(rendered(md));
      expect(rt(once)).toBe(once);
    }
  });

  it("a pasted HTML table keeps its cells; merged cells are split (GFM has none)", async () => {
    const { ed, el } = await editing("");
    const data = new DataTransfer();
    data.setData(
      "text/html",
      "<table><tr><th>A</th><th>B</th></tr><tr><td colspan=\"2\">wide</td></tr><tr><td><ul><li>x</li></ul></td><td>y</td></tr></table>",
    );
    data.setData("text/plain", "A B wide x y");
    el.querySelector(".ProseMirror")!.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    const md = ed.getMarkdown();
    expect(md).toMatch(/^\| A \| B \|\n\| --- \| --- \|\n\| wide \| \|\n/);
    expect(rt(md)).toBe(md);
  });
});

describe("description link clicks", () => {
  it("opens an autolinked or markdown http(s) URL in a new tab on plain click (even when unfocused)", async () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    try {
      const url = "https://www.sportpitt.md/ru/equipment/dumbbells-barbells/hms-stc55-detail";
      const { el } = mount(`${url}\n\nRead [the **spec**](https://example.com/spec)`);
      const links = el.querySelectorAll<HTMLAnchorElement>(".ProseMirror a");
      expect(links.length).toBe(2);

      // Click the first link directly while editor is unfocused.
      await userEvent.click(links[0]!);
      expect(open).toHaveBeenCalledWith(url, "_blank", "noopener,noreferrer");

      // Click nested <strong> inside the second link.
      open.mockClear();
      await userEvent.click(links[1]!.querySelector("strong")!);
      expect(open).toHaveBeenCalledWith("https://example.com/spec", "_blank", "noopener,noreferrer");
    } finally {
      open.mockRestore();
    }
  });

  it("opens a mailto link via _self", async () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    try {
      const { el } = mount("Write [us](mailto:hi@example.com)");
      const link = el.querySelector<HTMLAnchorElement>(".ProseMirror a")!;
      await userEvent.click(link);
      expect(open).toHaveBeenCalledWith("mailto:hi@example.com", "_self");
    } finally {
      open.mockRestore();
    }
  });

  it("does not open on Alt+click, double-click, non-empty selection, non-primary button, or att: links", async () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    try {
      const { el } = mount("Visit [Example](https://example.com) and [ref](att:not-a-uuid)");
      const [httpLink, attLink] = [...el.querySelectorAll<HTMLAnchorElement>(".ProseMirror a")];
      expect(httpLink).toBeDefined();
      expect(attLink?.getAttribute("href")).toBe("att:not-a-uuid");

      // Alt+click places caret without opening.
      httpLink!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, detail: 1, altKey: true }));
      expect(open).not.toHaveBeenCalled();

      // Double-click (word selection) does not open.
      httpLink!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, detail: 2 }));
      expect(open).not.toHaveBeenCalled();

      // Non-primary button does not open.
      httpLink!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 1, detail: 1 }));
      expect(open).not.toHaveBeenCalled();

      // Non-empty ProseMirror selection does not open.
      const pm = el.querySelector(".ProseMirror") as TiptapEditorHTMLElement;
      pm.editor!.chain().focus().selectAll().run();
      httpLink!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, detail: 1 }));
      expect(open).not.toHaveBeenCalled();

      // Internal att: link never calls window.open.
      await userEvent.click(attLink!);
      expect(open).not.toHaveBeenCalled();
    } finally {
      open.mockRestore();
    }
  });
});

describe("read-only (billing spec §5.4)", () => {
  const field = (el: HTMLElement) => el.querySelector<HTMLElement>(".ProseMirror")!;

  it("editable: false takes no typing; setEditable turns input on and off without an update", async () => {
    const onUpdate = vi.fn();
    const { ed, el } = mount("Wrap it", { editable: false, onUpdate });
    expect(field(el).getAttribute("contenteditable")).toBe("false");
    await userEvent.click(field(el));
    await userEvent.keyboard("x");
    expect(ed.getMarkdown()).toBe("Wrap it");
    expect(ed.dirty).toBe(false);
    ed.setEditable(true);
    expect(field(el).getAttribute("contenteditable")).toBe("true");
    ed.setEditable(false);
    expect(field(el).getAttribute("contenteditable")).toBe("false");
    expect(onUpdate).not.toHaveBeenCalled();
    expect(ed.dirty).toBe(false);
  });
});
