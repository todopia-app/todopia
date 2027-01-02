import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { novel, paragraphs, epub, pdf } from "../../../../../test/books";
import { DESKTOP, memoryFiles, PHONE, show } from "../../../../../test/life-harness";
import type { Book } from "../../../life/domain/types";
import { openBook } from "../../../life/reading/open";
import type { TextBook } from "../../../life/reading/types";
import Reader from "./Reader.svelte";
import { defaults, type ReaderSettings } from "./settings";
import { Stage } from "./stage";
import { TextPaper } from "./text-paper";

const KEY = "tp.life.reader.v1";
/** Pages turn at once, so that a test waits for nothing. */
const settle = (over: Partial<ReaderSettings> = {}) => localStorage.setItem(KEY, JSON.stringify({ ...defaults({ phone: false, still: true }), ...over }));
beforeEach(() => settle());
afterEach(() => localStorage.removeItem(KEY));

const book = (over: Partial<Book> = {}): Book => ({ id: "b1", title: "A Small Book", author: "Ann Author", c: "#2f689c", art: "waves", shelf: "want", page: 0, pages: 40, stars: 0, file: { id: "f1", type: "epub", size: 1, name: "a.epub" }, ...over });

async function open({ file, size = DESKTOP, over = {} }: { file?: Blob; size?: readonly [number, number]; over?: Partial<Book> } = {}) {
  const onclose = vi.fn();
  const opened = await show(Reader, { as: "blank", state: { books: [book(over)] }, files: memoryFiles({ f1: file ?? (await novel()) }), props: { id: "b1", onclose }, size });
  await expect.poll(() => document.querySelector(".rd .wait"), { timeout: 10_000 }).toBeNull();
  return { ...opened, onclose, now: () => opened.planner.s.books[0]! };
}
/** What can be read on the page that is open: the words whose boxes are on it. */
function read(): string {
  const stage = document.querySelector(".rd-stage")!.getBoundingClientRect();
  const sheet = document.querySelector(".clip:not([inert]) .sheet")!;
  const walker = document.createTreeWalker(sheet, NodeFilter.SHOW_TEXT);
  let words = "";
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const range = document.createRange();
    range.selectNodeContents(node);
    if ([...range.getClientRects()].some(({ left, right }) => left >= stage.left - 1 && right <= stage.right + 1)) words += `${node.nodeValue} `;
  }
  return words;
}
const key = (name: string) => userEvent.keyboard(`{${name}}`);
const button = (name: string | RegExp) => page.getByRole("button", { name, exact: typeof name === "string" });

describe("turning pages", () => {
  it("goes through the whole book and back, over the ends of its sections", async () => {
    await open();
    await expect.element(page.getByRole("dialog", { name: "A Small Book" })).toBeVisible();
    expect(read()).toContain("One");
    const seen: string[] = [read()];
    for (let i = 0; i < 60 && !document.querySelector(".over"); i++) {
      await key("ArrowRight");
      await expect.poll(() => document.querySelector(".over") !== null || read() !== seen.at(-1)).toBe(true);
      if (!document.querySelector(".over")) seen.push(read());
    }
    const all = seen.join(" ");
    for (const words of ["Two", "Deeper", "Three", "secret treasure"]) expect(all).toContain(words);
    await expect.element(page.getByRole("alertdialog", { name: "The end" })).toBeVisible();
    await button("Keep reading").click();
    for (const was of seen.slice(0, -1).reverse()) {
      await key("ArrowLeft");
      await expect.poll(read).toBe(was);
    }
    await key("ArrowLeft"); // nothing is before the first page
    await expect.poll(read).toBe(seen[0]);
  });

  it("lays a section out once for each sheet, however many pages are turned in it", async () => {
    const host = document.createElement("div");
    Object.assign(host.style, { position: "relative", width: "600px", height: "500px" });
    document.body.append(host);
    const text = (await openBook(await epub({ chapters: [paragraphs(60)] }))) as TextBook;
    const paper = new TextPaper(text);
    const settings = { ...defaults({ phone: true, still: false }), turn: "none" as const };
    const stage = new Stage(host, paper, { settings: () => settings, onmoved() {}, onend() {}, onpress() {} });
    await stage.layout({ width: 600, height: 500, top: 10, bottom: 10, double: false }, { s: 0, o: 0 });
    for (let i = 0; i < 8; i++) await stage.turn(1);
    for (let i = 0; i < 3; i++) await stage.turn(-1);
    expect(stage.sheet.at).toEqual({ s: 0, n: 5 });
    expect(paper.laid).toBe(2);
    stage.close();
    host.remove();
  });

  it("with a curl ends where it does without one, and a quick second press is not lost", async () => {
    settle({ turn: "curl" });
    const { screen } = await open();
    await key("ArrowRight");
    await key("ArrowRight");
    await expect.poll(() => document.querySelector(".turning"), { timeout: 3_000 }).toBeNull();
    const curled = read();
    settle();
    screen.unmount();
    await open();
    await key("ArrowRight");
    await key("ArrowRight");
    await expect.poll(read).toBe(curled);
  });

  it("by a press at the edge, two pages on a computer and one on a phone", async () => {
    await open();
    expect(document.querySelector(".rd-stage.double")).not.toBeNull();
    const first = read();
    await button("The next page").click();
    await expect.poll(read).not.toBe(first);
    await page.viewport(...PHONE);
    await expect.poll(() => document.querySelector(".rd-stage.double")).toBeNull();
  });
});

describe("the place", () => {
  it("is written when the book is closed, puts the book among those that are read, and is no step of undo", async () => {
    const { now, planner, screen } = await open();
    const origins: string[] = [];
    planner.subscribe((_next, _was, origin) => void origins.push(origin));
    await key("ArrowRight");
    await key("ArrowRight");
    expect(now().shelf).toBe("want"); // not at every turn
    screen.unmount();
    expect(now()).toMatchObject({ shelf: "now", spot: { s: expect.any(Number) as number, p: now().page } });
    expect(origins).toEqual(["reading"]);
  });
  it("is not touched by somebody who only looks inside", async () => {
    const { now, screen } = await open();
    screen.unmount();
    expect(now()).toEqual(book());
  });
  it("is opened again, in another size too", async () => {
    const { now, screen } = await open();
    for (let i = 0; i < 4; i++) await key("ArrowRight");
    screen.unmount();
    const words = now().spot!;
    await open({ over: { ...now() }, size: PHONE });
    const index = read();
    const text = (await (await openBook(await novel()) as TextBook).load(words.s)).root.textContent!;
    expect(index.replace(/\s+/g, "")).toContain(text.slice(words.o, words.o + 20).replace(/\s+/g, ""));
  });
  it("follows the shelf when its page was turned there", async () => {
    await open({ over: { shelf: "now", page: 39, spot: { s: 0, o: 0, p: 3 } } });
    expect(read()).not.toContain("One");
    await expect.element(page.getByText(/^3\d of 40$/)).toBeVisible();
  });
});

describe("going elsewhere", () => {
  it("by the contents, and back to where one was", async () => {
    await open();
    await userEvent.keyboard("t");
    await button(/^Deeper/).click();
    await expect.poll(read).toContain("Deeper");
    await expect.element(page.getByRole("tab", { name: "Contents" })).not.toBeInTheDocument(); // the panel is gone
    await button(/^Back to page 1$/).click();
    await expect.poll(read).toContain("One");
  });
  it("⌘Z goes back through the turns and the jumps, ⇧⌘Z on again, in any layout", async () => {
    await open();
    const undo = () => userEvent.keyboard("{Control>}z{/Control}");
    const redo = () => userEvent.keyboard("{Control>}{Shift>}z{/Shift}{/Control}");
    const first = read();
    await key("ArrowRight");
    await expect.poll(read).not.toBe(first);
    const second = read();
    await userEvent.keyboard("t");
    await button(/^Deeper/).click();
    await expect.poll(read).toContain("Deeper");
    const third = read();
    await undo();
    await expect.poll(read).toBe(second);
    await expect.element(button(/^Back to page/)).not.toBeInTheDocument(); // one is there
    await undo();
    await expect.poll(read).toBe(first);
    await undo(); // nothing is before it
    expect(read()).toBe(first);
    await redo();
    await expect.poll(read).toBe(second);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Я", code: "KeyZ", metaKey: true, shiftKey: true, cancelable: true }));
    await expect.poll(read).toBe(third);
    await undo();
    await expect.poll(read).toBe(second);
    await key("ArrowLeft"); // another way: what was ahead is gone
    await expect.poll(read).toBe(first);
    await redo();
    expect(read()).toBe(first);
  });
  it("⌘Z ends a turn that is under way and takes it back", async () => {
    settle({ turn: "slide" });
    await open();
    const first = read();
    await key("ArrowRight");
    await userEvent.keyboard("{Control>}z{/Control}");
    await expect.poll(() => document.querySelector(".turning"), { timeout: 3_000 }).toBeNull();
    await expect.poll(read).toBe(first);
  });
  it("the slider gives the keys back to the pages when a hand lets it go", async () => {
    await open();
    const slider = page.getByRole("slider", { name: "Place in the book" }).element() as HTMLInputElement;
    document.documentElement.dataset.input = "pointer";
    slider.focus();
    slider.value = "0.6";
    for (const type of ["input", "change"]) slider.dispatchEvent(new Event(type, { bubbles: true }));
    await expect.element(button(/^Back to page 1$/)).toBeInTheDocument();
    expect(document.activeElement).not.toBe(slider);
    delete document.documentElement.dataset.input;
  });
  it("by a link; a note is shown in place and goes with Esc", async () => {
    const { onclose } = await open();
    (document.querySelector(".clip:not([inert]) a[data-href='#fn1']") as HTMLElement).dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, isPrimary: true, button: 0, pointerId: 1 }));
    document.querySelector(".clip:not([inert]) a[data-href='#fn1']")!.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, isPrimary: true, pointerId: 1 }));
    await expect.element(page.getByRole("note")).toHaveTextContent("The note itself.");
    await key("Escape");
    await expect.element(page.getByRole("note")).not.toBeInTheDocument();
    expect(onclose).not.toHaveBeenCalled();
    await key("Escape");
    expect(onclose).toHaveBeenCalledOnce();
  });
  it("by a search in the whole book", async () => {
    await open();
    await userEvent.keyboard("/");
    await page.getByRole("textbox", { name: "Search in the book" }).fill("secret treasure");
    await expect.element(page.getByText("1 place")).toBeVisible();
    await button(/secret treasure/).click();
    await expect.poll(read).toContain("secret treasure");
    expect(CSS.highlights.get("tp-book-found")?.size).toBeGreaterThan(0);
  });
});

describe("what is marked", () => {
  const select = (from: number, to: number) => {
    const words = document.querySelector(".clip:not([inert]) p:nth-of-type(2)")!.firstChild!;
    document.getSelection()!.setBaseAndExtent(words, from, words, to);
  };
  it("a passage gets a colour and a note, and can be let go", async () => {
    const { planner } = await open();
    select(3, 19);
    await button("Green").click();
    expect(planner.s.marks).toEqual([expect.objectContaining({ book: "b1", s: 0, c: "green", text: "The quick brown" })]);
    expect(CSS.highlights.get("tp-book-green")?.size).toBeGreaterThan(0);
    await button("Write a note").click();
    await page.getByRole("textbox", { name: "Your note" }).fill("My fox");
    await button("Save").click();
    expect(planner.s.marks[0]!.note).toBe("My fox");
    await userEvent.keyboard("t");
    await page.getByRole("tab", { name: "Quotes" }).click();
    await expect.element(page.getByText("My fox")).toBeVisible();
    await button("Delete").click();
    expect(planner.s.marks).toEqual([]);
  });
  it("what is being selected stays selected when a typeface comes late", async () => {
    const { planner } = await open();
    select(3, 19);
    const text = document.querySelector(".clip:not([inert]) .book-text")!.firstChild;
    document.fonts.dispatchEvent(new Event("loadingdone"));
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(document.querySelector(".clip:not([inert]) .book-text")!.firstChild).toBe(text);
    expect(document.getSelection()!.toString()).toBe("The quick brown ");
    await button("Green").click();
    expect(planner.s.marks.length).toBe(1);
  });
  it("a page gets a bookmark, and loses it", async () => {
    const { planner } = await open();
    await userEvent.keyboard("b");
    expect(planner.s.marks).toEqual([expect.objectContaining({ book: "b1", s: 0, o: 0, p: 1, text: expect.stringMatching(/^One A word/) as string })]);
    await expect.element(button("Remove the bookmark")).toHaveAttribute("aria-pressed", "true");
    await userEvent.keyboard("b");
    expect(planner.s.marks).toEqual([]);
  });
  it("nothing is marked and nothing written without access", async () => {
    const { planner, now, screen } = await open();
    planner.locked = true;
    await userEvent.keyboard("b");
    await key("ArrowRight");
    screen.unmount();
    expect(planner.s.marks).toEqual([]);
    expect(now()).toEqual(book());
  });
});

describe("the look", () => {
  const kept = () => JSON.parse(localStorage.getItem(KEY)!) as ReaderSettings;
  it("changes at once, is kept on the device and leaves the reader at his place", async () => {
    await open();
    for (let i = 0; i < 3; i++) await key("ArrowRight");
    const first = read().trim().slice(0, 12);
    await userEvent.keyboard("a");
    await button("Sepia").click();
    await button("Larger text").click();
    await button("Lora").click();
    await button("Slide").click();
    expect(kept()).toMatchObject({ theme: "sepia", size: 21, font: "lora", turn: "slide" });
    await expect.poll(read).toContain(first);
    const text = document.querySelector(".clip:not([inert]) .book-text")!;
    expect(getComputedStyle(text).fontSize).toBe("21px");
    expect(getComputedStyle(text).fontFamily).toContain("Lora");
  });
  it("dims the page", async () => {
    await open();
    await userEvent.keyboard("a");
    await page.getByRole("slider", { name: "Brightness" }).fill("0.5");
    expect(kept().brightness).toBe(0.5);
    expect(Number(getComputedStyle(document.querySelector(".dim")!).opacity)).toBeGreaterThan(0.3);
  });
});

it("on a phone the bars come with a press in the middle, and the panels from below", async () => {
  const { onclose } = await open({ size: PHONE });
  await expect.poll(() => document.querySelector("header.shown")).toBeNull();
  await userEvent.click(document.querySelector(".rd-stage")!);
  await expect.element(button("Back to the books")).toBeVisible();
  await button("Text and theme").click();
  await expect.element(button("Sepia")).toBeVisible();
  await key("Escape");
  await expect.element(button("Sepia")).not.toBeInTheDocument();
  expect(onclose).not.toHaveBeenCalled();
});

it("the end: the book goes to the finished ones when the person says so", async () => {
  const { now, onclose } = await open({ over: { shelf: "now" } });
  await key("End");
  await expect.poll(read).toContain("rain keeps falling");
  for (let i = 0; i < 4 && !document.querySelector(".over"); i++) {
    await key("ArrowRight");
    await new Promise((resolve) => setTimeout(resolve, 60));
  }
  expect(now().shelf).toBe("now");
  await button("I have finished it").click();
  expect(now()).toMatchObject({ shelf: "done", page: 40 });
  expect(onclose).toHaveBeenCalledOnce();
});

describe("a PDF", () => {
  const over = { pages: 5, file: { id: "f1", type: "pdf", size: 1, name: "a.pdf" } } as const;
  const words = () => [...document.querySelectorAll(".clip:not([inert]) .textLayer")].map(({ textContent }) => textContent);
  it("lies open as a book: its first page alone, then two and two", async () => {
    await open({ file: pdf(["one", "two", "three", "four", "five"]), over });
    await expect.poll(words).toEqual(["one"]);
    await key("ArrowRight");
    await expect.poll(words).toEqual(["two", "three"]);
    await key("ArrowRight");
    await expect.poll(words).toEqual(["four", "five"]);
    await expect.element(page.getByText("4 of 5")).toBeVisible();
    await key("ArrowLeft");
    await expect.poll(words).toEqual(["two", "three"]);
  });
  it("follows its own links and its contents", async () => {
    await open({ file: pdf(["one", "two", "three", "four", "five"]), over });
    await expect.poll(() => document.querySelector(".clip:not([inert]) .pdf-link")).not.toBeNull();
    await userEvent.keyboard("t");
    await button(/The last page/).click();
    await expect.poll(words).toEqual(["four", "five"]);
  });
});

it("says why a book does not open", async () => {
  await show(Reader, { as: "blank", state: { books: [book()] }, files: memoryFiles(), props: { id: "b1", onclose() {} } });
  await expect.element(page.getByText(/has not come from your other device/)).toBeVisible();
  document.querySelector<HTMLDialogElement>(".rd")!.close();
  await show(Reader, { as: "blank", state: { books: [book()] }, files: memoryFiles({ f1: new Blob(["no book"]) }), props: { id: "b1", onclose() {} } });
  await expect.element(page.getByText(/damaged and cannot be opened/)).toBeVisible();
});
