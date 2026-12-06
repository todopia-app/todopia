import { afterEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import { isApplePlatform } from "../../commands";
import MarkdownEditor from "./MarkdownEditor.svelte";
import { createMarkdownEditor, type MarkdownEditor as RawEditor } from "./markdown";

const mounted: RawEditor[] = [];
const hosts: HTMLElement[] = [];

function mountRaw(markdown = "") {
  const el = document.createElement("div");
  document.body.append(el);
  hosts.push(el);
  const ed = createMarkdownEditor(el, {
    markdown,
    placeholder: "Description",
    onUpdate: () => {},
    onBlur: () => {},
  });
  mounted.push(ed);
  return { ed, el };
}

afterEach(() => {
  for (const ed of mounted.splice(0)) ed.destroy();
  for (const el of hosts.splice(0)) el.remove();
});

/** Selects the text range `[start, end)` inside the first matching node of `el`. */
function selectText(el: HTMLElement, selector: string, start: number, end: number) {
  const node = el.querySelector(selector)!.firstChild!;
  const range = document.createRange();
  range.setStart(node, start);
  range.setEnd(node, end);
  const sel = document.getSelection()!;
  sel.removeAllRanges();
  sel.addRange(range);
}

describe("Highlight mark and markdown syntax", () => {
  it("renders default ==text== and TickTick =={#hex}text== as <mark> and round-trips both", () => {
    const md = "Plain ==yellow== and =={#ffe500}Антон Гладков== and =={#4da6ff}blue==.";
    const { ed, el } = mountRaw(md);
    const marks = [...el.querySelectorAll("mark")];
    expect(marks.map((m) => m.textContent)).toEqual(["yellow", "Антон Гладков", "blue"]);
    expect(marks[0]!.getAttribute("data-color")).toBeNull();
    expect(marks[1]!.getAttribute("data-color")).toBe("#ffe500");
    expect(marks[1]!.style.getPropertyValue("--hl")).toBe("#ffe500");
    expect(marks[2]!.getAttribute("data-color")).toBe("#4da6ff");
    expect(ed.getMarkdown()).toBe(md);
    expect(ed.dirty).toBe(false);
  });

  it("renders legacy imported **{#ffe500}text** as a highlight without showing the hex prefix and normalises on edit", async () => {
    const { ed, el } = mountRaw("- **{#ffe500}Антон Гладков**\n  - Quote");
    const mark = el.querySelector("mark");
    expect(mark).not.toBeNull();
    expect(mark!.textContent).toBe("Антон Гладков");
    expect(mark!.getAttribute("data-color")).toBe("#ffe500");
    expect(el.querySelector("strong")).toBeNull();
    expect(el.textContent).not.toContain("{#ffe500}");
    expect(ed.dirty).toBe(false);

    // Editing saves canonically as `=={#ffe500}...==`.
    ed.focus();
    const p = el.querySelectorAll("p")[1]!.firstChild!;
    document.getSelection()!.collapse(p, p.textContent!.length);
    await userEvent.keyboard("!");
    expect(ed.dirty).toBe(true);
    expect(ed.getMarkdown()).toBe("- =={#ffe500}Антон Гладков==\n  - Quote!");
  });

  it("converts typed ==text== and =={#hex}a== inline without bleeding highlight onto later typing", async () => {
    const { ed, el } = mountRaw("");
    ed.focus();
    await userEvent.keyboard("Note ==focus== next");
    expect(el.querySelector("mark")?.textContent).toBe("focus");
    expect(ed.getMarkdown()).toBe("Note ==focus== next");

    await userEvent.keyboard(" =={{#4da6ff}a== end");
    const marks = [...el.querySelectorAll("mark")];
    expect(marks.map((m) => [m.textContent, m.getAttribute("data-color")])).toEqual([
      ["focus", null],
      ["a", "#4da6ff"],
    ]);
    expect(ed.getMarkdown()).toBe("Note ==focus== next =={#4da6ff}a== end");
  });

  it("preserves highlights on plain-text markdown paste and HTML <mark> paste", () => {
    const { ed, el } = mountRaw("");
    ed.focus();
    const pm = el.querySelector(".ProseMirror")!;

    const plain = new DataTransfer();
    plain.setData("text/plain", "See ==urgent== and =={#ff6b81}alert==");
    pm.dispatchEvent(new ClipboardEvent("paste", { clipboardData: plain, bubbles: true, cancelable: true }));
    expect(ed.getMarkdown()).toBe("See ==urgent== and =={#ff6b81}alert==");

    ed.setMarkdown("");
    const html = new DataTransfer();
    html.setData("text/html", '<p>Copy <mark style="background-color: rgb(255, 229, 0)">yellow</mark></p>');
    html.setData("text/plain", "Copy yellow");
    pm.dispatchEvent(new ClipboardEvent("paste", { clipboardData: html, bubbles: true, cancelable: true }));
    expect(ed.getMarkdown()).toBe("Copy =={#ffe500}yellow==");
  });

  it("Mod-Shift-h toggles highlight on and removes any existing highlight colour in one press", async () => {
    const mod = isApplePlatform() ? "Meta" : "Control";
    const { ed, el } = mountRaw("Hello world");
    ed.focus();
    selectText(el, "p", 6, 11);
    await userEvent.keyboard(`{${mod}>}{Shift>}h{/Shift}{/${mod}}`);
    expect(ed.getMarkdown()).toBe("Hello ==world==");

    // One press also removes a coloured TickTick highlight.
    ed.setMarkdown("=={#ffe500}Антон Гладков==");
    ed.focus();
    selectText(el, "mark", 0, "Антон Гладков".length);
    await userEvent.keyboard(`{${mod}>}{Shift>}h{/Shift}{/${mod}}`);
    expect(ed.getMarkdown()).toBe("Антон Гладков");
  });
});

describe("MarkdownEditor selection toolbar and highlight painting", () => {
  it("paints a visible background on <mark> in both light and dark schemes", async () => {
    const screen = await render(MarkdownEditor, {
      doc: "t1",
      markdown: "==yellow== and =={#4da6ff}blue==",
      placeholder: "Description",
      label: "Description",
      onupdate: vi.fn(),
      onblur: vi.fn(),
    });
    const marks = screen.container.querySelectorAll("mark");
    expect(marks).toHaveLength(2);
    const bg = getComputedStyle(marks[0]!).backgroundColor;
    expect(bg).not.toBe("rgba(0, 0, 0, 0)");
    expect(bg).not.toBe("transparent");
    expect(getComputedStyle(marks[1]!).backgroundColor).not.toBe(bg);
  });

  it("shows the floating toolbar on text selection, toggles highlight and colours, and dismisses on Esc without closing parent", async () => {
    const parentEsc = vi.fn();
    const wrapper = document.createElement("div");
    wrapper.addEventListener("keydown", (e) => {
      if (e.key === "Escape") parentEsc();
    });
    document.body.append(wrapper);
    hosts.push(wrapper);

    const screen = await render(MarkdownEditor, {
      target: wrapper,
      props: {
        doc: "t2",
        markdown: "Read this quote carefully",
        placeholder: "Description",
        label: "Description",
        onupdate: vi.fn(),
        onblur: vi.fn(),
      },
    });
    const inst = screen.component as unknown as { focus(): void; getMarkdown(): string };
    inst.focus();
    await expect.element(page.getByRole("toolbar", { name: "Text formatting" })).not.toBeInTheDocument();

    // Select "this quote".
    selectText(screen.container, "p", 5, 15);
    const toolbar = page.getByRole("toolbar", { name: "Text formatting" });
    await expect.element(toolbar).toBeVisible();

    // 1-click Highlight applies default yellow (`==...==`).
    const hlBtn = page.getByRole("button", { name: "Highlight", exact: true });
    await hlBtn.click();
    expect(inst.getMarkdown()).toBe("Read ==this quote== carefully");
    await expect.element(hlBtn).toHaveAttribute("aria-pressed", "true");

    // Open colour swatches and switch to Blue (`=={#4da6ff}...==`).
    await page.getByRole("button", { name: "Highlight color" }).click();
    await expect.element(page.getByRole("group", { name: "Highlight colors" })).toBeVisible();
    await page.getByRole("button", { name: "Highlight Blue" }).click();
    expect(inst.getMarkdown()).toBe("Read =={#4da6ff}this quote== carefully");
    await expect.element(page.getByRole("group", { name: "Highlight colors" })).not.toBeInTheDocument();

    // Bold combines cleanly with Highlight without dropping focus.
    await page.getByRole("button", { name: "Bold" }).click();
    expect(inst.getMarkdown()).toContain("=={#4da6ff}");
    expect(inst.getMarkdown()).toContain("**");

    // Remove highlight via swatch clear button.
    await page.getByRole("button", { name: "Highlight color" }).click();
    await page.getByRole("button", { name: "Remove highlight" }).click();
    expect(inst.getMarkdown()).toBe("Read **this quote** carefully");

    // Esc closes swatch palette first, then toolbar, never reaching the enclosing dialog.
    await page.getByRole("button", { name: "Highlight color" }).click();
    await expect.element(page.getByRole("group", { name: "Highlight colors" })).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.element(page.getByRole("group", { name: "Highlight colors" })).not.toBeInTheDocument();
    await expect.element(toolbar).toBeVisible();
    expect(parentEsc).not.toHaveBeenCalled();

    await userEvent.keyboard("{Escape}");
    await expect.element(toolbar).not.toBeInTheDocument();
    expect(parentEsc).not.toHaveBeenCalled();

    // Next Esc reaches the enclosing dialog.
    await userEvent.keyboard("{Escape}");
    expect(parentEsc).toHaveBeenCalledTimes(1);
  });

  it("hides the selection toolbar inside code blocks", async () => {
    const screen = await render(MarkdownEditor, {
      doc: "t3",
      markdown: "```ts\nconst x = 1;\n```",
      placeholder: "Description",
      label: "Description",
      onupdate: vi.fn(),
      onblur: vi.fn(),
    });
    const inst = screen.component as unknown as { focus(): void };
    inst.focus();
    selectText(screen.container, "pre code", 0, 5);
    await expect.element(page.getByRole("toolbar", { name: "Text formatting" })).not.toBeInTheDocument();
  });
});
