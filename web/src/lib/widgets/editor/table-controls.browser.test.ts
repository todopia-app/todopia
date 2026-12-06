import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import { isApplePlatform } from "../../commands";
import "../../ui/tokens.css";
import MarkdownEditor from "./MarkdownEditor.svelte";
import { loadTables } from "./tables-chunk";

// The table's visible controls and the caret's ways out of a table (the table-controls amendments of
// spec M2c §6.5, 2026-11-18 and 2026-11-19): the row / column grips and their menu, the edge "+"
// strips, ↑ ↓ ← → and Enter at the table's edges. Through the Svelte field, so the controls have their
// styles (hover, `hidden`, the popover).

beforeAll(async () => {
  await loadTables();
});

beforeEach(async () => {
  await page.viewport(800, 600);
});

const outside: HTMLElement[] = [];
afterEach(() => {
  for (const el of outside.splice(0)) el.remove();
  document.body.style.paddingTop = "";
});

const TABLE = "| a | b |\n| --- | --- |\n| 1 | 2 |";
const mod = () => (isApplePlatform() ? "Meta" : "Control");

/** The field on `markdown`, focused, with the caret at the end of its first text block. */
async function field(markdown: string, style = "") {
  const screen = await render(MarkdownEditor, {
    props: { doc: "t1", markdown, placeholder: "Description", label: "Description", onupdate: () => {}, onblur: () => {} },
  });
  screen.container.style.cssText = style;
  const el = screen.container.querySelector<HTMLElement>(".md")!;
  const pm = el.querySelector<HTMLElement>(".ProseMirror")!;
  screen.component.focus();
  await expect.poll(() => document.activeElement === pm).toBe(true);
  const grip = (axis: "row" | "col") => el.querySelector<HTMLButtonElement>(`.table-grip-${axis}`);
  const shown = (axis: "row" | "col") => {
    const g = grip(axis);
    return !!g && !g.hidden && g.getBoundingClientRect().width > 0;
  };
  const menu = () => el.querySelector<HTMLElement>(".table-menu");
  const menuOpen = () => !!menu()?.matches(":popover-open");
  const item = (label: string) => [...menu()!.querySelectorAll<HTMLButtonElement>("[role=menuitem]")].find((b) => b.textContent === label)!;
  return { el, pm, md: () => screen.component.getMarkdown(), grip: (axis: "row" | "col") => grip(axis)!, shown, menu, menuOpen, item };
}

/** Puts the caret at the start / end of the text of the cell at (row, column) of the first table. */
async function caretIn(el: HTMLElement, row: number, column: number, at: "start" | "end" = "end") {
  const p = el.querySelectorAll("tr")[row]!.children[column]!.querySelector("p")!;
  document.getSelection()!.collapse(p, at === "start" ? 0 : p.childNodes.length);
  // ProseMirror reads the DOM selection on `selectionchange`.
  await new Promise((r) => setTimeout(r, 30));
}

/** Where the caret is: the tag of its text block and whether that block is inside a table. */
function caretBlock() {
  const n = document.getSelection()!.anchorNode!;
  const block = (n instanceof Element ? n : n.parentElement)!.closest("p, h1, h2, h3, li")!;
  return { tag: block.tagName.toLowerCase(), inTable: !!block.closest("table") };
}

describe("leaving a table", () => {
  it("↓ in the last row of a table that ends the description goes into a new paragraph after it", async () => {
    const f = await field(TABLE);
    await caretIn(f.el, 1, 0);
    await userEvent.keyboard("{ArrowDown}");
    expect(caretBlock()).toEqual({ tag: "p", inTable: false });
    // The empty paragraph is not written.
    expect(f.md()).toBe(TABLE);
    await userEvent.keyboard("After.");
    expect(f.md()).toBe(`${TABLE}\n\nAfter.`);
  });

  it("→ at the very end of the last cell does the same; elsewhere it stays in the table", async () => {
    const f = await field(TABLE);
    await caretIn(f.el, 1, 0);
    await userEvent.keyboard("{ArrowRight}x");
    expect(f.md()).toBe("| a | b |\n| --- | --- |\n| 1 | x2 |");
    await caretIn(f.el, 1, 1);
    await userEvent.keyboard("{ArrowRight}After.");
    expect(f.md()).toBe("| a | b |\n| --- | --- |\n| 1 | x2 |\n\nAfter.");
  });

  it("↑ in the first row of a table that starts the description goes into a new paragraph before it", async () => {
    const f = await field(TABLE);
    await caretIn(f.el, 0, 1);
    await userEvent.keyboard("{ArrowUp}");
    expect(caretBlock()).toEqual({ tag: "p", inTable: false });
    expect(f.md()).toBe(TABLE);
    await userEvent.keyboard("Intro.");
    expect(f.md()).toBe(`Intro.\n\n${TABLE}`);
  });

  it("← at the very start of the first cell does the same", async () => {
    const f = await field(TABLE);
    await caretIn(f.el, 0, 0, "start");
    await userEvent.keyboard("{ArrowLeft}Intro.");
    expect(f.md()).toBe(`Intro.\n\n${TABLE}`);
  });

  it("with a block after the table, ↓ goes into it and adds nothing", async () => {
    const f = await field(`${TABLE}\n\nNext.`);
    await caretIn(f.el, 1, 0);
    await userEvent.keyboard("{ArrowDown}");
    expect(caretBlock()).toEqual({ tag: "p", inTable: false });
    expect(f.pm.querySelectorAll(":scope > p").length).toBe(1);
  });

  it("Enter in an empty last row removes it and leaves the table; in a filled one it adds a row", async () => {
    const f = await field(TABLE);
    await caretIn(f.el, 1, 1);
    // A filled last row: a new row (the caret in it); Enter again on that empty row leaves.
    await userEvent.keyboard("{Enter}");
    expect(f.el.querySelectorAll("tr").length).toBe(3);
    await userEvent.keyboard("{Enter}");
    expect(f.el.querySelectorAll("tr").length).toBe(2);
    expect(caretBlock()).toEqual({ tag: "p", inTable: false });
    await userEvent.keyboard("After.");
    expect(f.md()).toBe(`${TABLE}\n\nAfter.`);
  });

  it("Enter in the empty header row of a header-only table adds a row (the header row stays)", async () => {
    const f = await field("| a |\n| --- |");
    await caretIn(f.el, 0, 0);
    await userEvent.keyboard("{Backspace}{Enter}");
    expect(f.el.querySelectorAll("tr").length).toBe(2);
    expect(caretBlock().inTable).toBe(true);
  });

  it("/table at the end leaves an empty paragraph after the table, which is not written", async () => {
    const f = await field("Text.");
    const p = f.pm.querySelector("p")!;
    document.getSelection()!.collapse(p, 1);
    await userEvent.keyboard("{Enter}/table{Enter}");
    expect(f.pm.lastElementChild?.tagName).toBe("P");
    expect(f.md()).toBe("Text.\n\n| | | |\n| --- | --- | --- |\n| | | |\n| | | |");
    // Enter down the first column to the empty last row, Enter there: into the paragraph after (the
    // same one, not a second).
    await userEvent.keyboard("{Enter}{Enter}{Enter}After.");
    expect(f.pm.querySelectorAll(":scope > p").length).toBe(2);
    expect(f.md()).toBe("Text.\n\n| | | |\n| --- | --- | --- |\n| | | |\n\nAfter.");
  });
});

type Field = Awaited<ReturnType<typeof field>>;

const cellEl = (f: Field, row: number, column: number) => f.el.querySelectorAll("tr")[row]!.children[column] as HTMLElement;

/** Hovers the cell at (row, column), presses its row / column grip and waits for the menu. */
async function openGrip(f: Field, row: number, column: number, axis: "row" | "col") {
  await hover(cellEl(f, row, column));
  await expect.poll(() => f.shown(axis)).toBe(true);
  await userEvent.click(f.grip(axis));
  await expect.poll(f.menuOpen).toBe(true);
}

/** A spot outside the field to move the mouse to. */
function away() {
  const d = document.createElement("div");
  d.style.height = "40px";
  document.body.append(d);
  outside.push(d);
  return d;
}

/** Moves the mouse over the cell `el` (vitest's own locator for an element names a header cell "cell", which Playwright calls "columnheader"). */
const hover = (el: Element) =>
  (el.tagName === "TH" ? page.getByRole("columnheader", { name: el.textContent!, exact: true }) : page.elementLocator(el)).hover();

const selectedCells = (f: Field) => [...f.el.querySelectorAll(".selectedCell")].map((c) => c.textContent);

describe("the row and column grips", () => {
  it("show for the cell under the mouse: the column grip on the table's top edge, the row grip on its left edge", async () => {
    document.body.style.paddingTop = "100px";
    const f = await field(`Intro.\n\n${TABLE}`);
    f.pm.blur();
    const spot = away();
    expect(f.shown("row") || f.shown("col")).toBe(false);
    await hover(cellEl(f, 1, 1));
    await expect.poll(() => f.shown("col")).toBe(true);
    expect(f.shown("row")).toBe(true);
    const table = f.el.querySelector("table")!.getBoundingClientRect();
    const cell = cellEl(f, 1, 1).getBoundingClientRect();
    const col = f.grip("col").getBoundingClientRect();
    const row = f.grip("row").getBoundingClientRect();
    expect(Math.abs(col.top + col.height / 2 - table.top)).toBeLessThanOrEqual(1);
    expect(Math.abs(col.left + col.width / 2 - (cell.left + cell.width / 2))).toBeLessThanOrEqual(1);
    expect(Math.abs(row.left + row.width / 2 - table.left)).toBeLessThanOrEqual(1);
    expect(Math.abs(row.top + row.height / 2 - (cell.top + cell.height / 2))).toBeLessThanOrEqual(1);
    // Another cell moves them; leaving the table (the field without the focus) hides them.
    await hover(cellEl(f, 0, 0));
    await expect.poll(() => Math.round(f.grip("row").getBoundingClientRect().top)).toBeLessThan(Math.round(row.top));
    await userEvent.hover(spot);
    await expect.poll(() => f.shown("col")).toBe(false);
    expect(f.shown("row")).toBe(false);
  });

  it("show for the caret's cell while the field has the focus, and hide when it leaves", async () => {
    document.body.style.paddingTop = "100px";
    const f = await field(`Intro.\n\n${TABLE}`);
    await userEvent.hover(away());
    expect(f.shown("col")).toBe(false);
    await caretIn(f.el, 1, 1);
    await expect.poll(() => f.shown("col")).toBe(true);
    const cell = cellEl(f, 1, 1).getBoundingClientRect();
    const col = f.grip("col").getBoundingClientRect();
    expect(Math.abs(col.left + col.width / 2 - (cell.left + cell.width / 2))).toBeLessThanOrEqual(1);
    const p = f.pm.querySelector(":scope > p")!;
    document.getSelection()!.collapse(p, 1);
    await expect.poll(() => f.shown("col")).toBe(false);
    await caretIn(f.el, 1, 0);
    await expect.poll(() => f.shown("col")).toBe(true);
    const input = document.createElement("input");
    document.body.append(input);
    outside.push(input);
    input.focus();
    await expect.poll(() => f.shown("col")).toBe(false);
  });

  it("a press selects the row / column and opens its menu", async () => {
    document.body.style.paddingTop = "100px";
    const f = await field("| a | b |\n| --- | --- |\n| 1 | 2 |\n| 3 | 4 |");
    await openGrip(f, 1, 1, "col");
    expect(selectedCells(f)).toEqual(["b", "2", "4"]);
    expect(f.grip("col").getAttribute("aria-expanded")).toBe("true");
    expect([...f.menu()!.querySelectorAll("[role=menuitem]")].map((b) => b.textContent)).toEqual([
      "Add column left",
      "Add column right",
      "Delete column",
      "Delete table",
    ]);
    // Under the grip.
    expect(f.menu()!.getBoundingClientRect().top).toBeGreaterThanOrEqual(f.grip("col").getBoundingClientRect().bottom);
    // A press outside closes it.
    await userEvent.click(cellEl(f, 2, 0));
    await expect.poll(f.menuOpen).toBe(false);
    expect(f.grip("col").getAttribute("aria-expanded")).toBe("false");
    await openGrip(f, 2, 0, "row");
    expect(selectedCells(f)).toEqual(["3", "4"]);
    expect([...f.menu()!.querySelectorAll("[role=menuitem]")].map((b) => b.textContent)).toEqual([
      "Add row above",
      "Add row below",
      "Delete row",
      "Delete table",
    ]);
  });

  it("each action edits the table and puts the caret into the new row / column", async () => {
    const f = await field(TABLE);
    const steps: [number, number, "row" | "col", string, string][] = [
      [1, 1, "row", "Add row above", "| a | b |\n| --- | --- |\n| | x |\n| 1 | 2 |"],
      [1, 0, "row", "Add row below", "| a | b |\n| --- | --- |\n| | x |\n| y | |\n| 1 | 2 |"],
      [0, 1, "col", "Add column left", "| a | z | b |\n| --- | --- | --- |\n| | | x |\n| y | | |\n| 1 | | 2 |"],
      [3, 0, "col", "Add column right", "| a | | z | b |\n| --- | --- | --- | --- |\n| | | | x |\n| y | | | |\n| 1 | w | | 2 |"],
    ];
    const typed = ["x", "y", "z", "w"];
    for (const [i, [row, column, axis, label, md]] of steps.entries()) {
      await openGrip(f, row, column, axis);
      await userEvent.click(f.item(label));
      await expect.poll(f.menuOpen).toBe(false);
      await expect.poll(() => document.activeElement).toBe(f.pm);
      await userEvent.keyboard(typed[i]!);
      expect(f.md(), label).toBe(md);
    }
    await openGrip(f, 1, 2, "col");
    await userEvent.click(f.item("Delete column"));
    expect(f.md()).toBe("| a | | b |\n| --- | --- | --- |\n| | | x |\n| y | | |\n| 1 | w | 2 |");
    await openGrip(f, 2, 0, "row");
    await userEvent.click(f.item("Delete row"));
    expect(f.md()).toBe("| a | | b |\n| --- | --- | --- |\n| | | x |\n| 1 | w | 2 |");
    await openGrip(f, 1, 0, "row");
    await userEvent.click(f.item("Delete table"));
    expect(f.el.querySelector("table")).toBeNull();
    expect(f.md()).toBe("");
    await expect.poll(() => f.shown("row")).toBe(false);
  });

  it("a row added above the header row becomes the header row", async () => {
    const f = await field(TABLE);
    await openGrip(f, 0, 0, "row");
    await userEvent.click(f.item("Add row above"));
    await userEvent.keyboard("h");
    expect(f.md()).toBe("| h | |\n| --- | --- |\n| a | b |\n| 1 | 2 |");
    expect([...f.el.querySelectorAll("tr")].map((r) => r.firstElementChild!.tagName)).toEqual(["TH", "TD", "TD"]);
  });

  it("deleting the header row promotes the next row, one undo step with the deletion", async () => {
    const f = await field("| a | b |\n| --- | --- |\n| 1 | 2 |\n| 3 | 4 |");
    await openGrip(f, 0, 0, "row");
    await userEvent.click(f.item("Delete row"));
    expect(f.md()).toBe("| 1 | 2 |\n| --- | --- |\n| 3 | 4 |");
    expect(f.el.querySelector("tr")!.firstElementChild!.tagName).toBe("TH");
    await expect.poll(() => document.activeElement).toBe(f.pm);
    await userEvent.keyboard(`{${mod()}>}z{/${mod()}}`);
    expect(f.md()).toBe("| a | b |\n| --- | --- |\n| 1 | 2 |\n| 3 | 4 |");
  });

  it("deleting the only row or column deletes the table", async () => {
    const f = await field("| a |\n| --- |\n| 1 |\n\nNext.");
    await openGrip(f, 1, 0, "col");
    await userEvent.click(f.item("Delete column"));
    expect(f.md()).toBe("Next.");
  });

  it("an action is one step of the field's undo history", async () => {
    const f = await field(TABLE);
    await openGrip(f, 1, 1, "col");
    await userEvent.click(f.item("Add column right"));
    expect(f.md()).toBe("| a | b | |\n| --- | --- | --- |\n| 1 | 2 | |");
    await expect.poll(() => document.activeElement).toBe(f.pm);
    await userEvent.keyboard(`{${mod()}>}z{/${mod()}}`);
    expect(f.md()).toBe(TABLE);
    await userEvent.keyboard(`{${mod()}>}{Shift>}z{/Shift}{/${mod()}}`);
    expect(f.md()).toBe("| a | b | |\n| --- | --- | --- |\n| 1 | 2 | |");
  });

  it("the menu works by keyboard: ↑ / ↓ move, Enter acts, Esc returns to the field with the row selected", async () => {
    const f = await field("| a | b |\n| --- | --- |\n| 1 | 2 |\n| 3 | 4 |");
    let escapes = 0;
    const count = (e: KeyboardEvent) => void (e.key === "Escape" && escapes++);
    document.addEventListener("keydown", count);
    try {
      await openGrip(f, 1, 0, "row");
      expect(document.activeElement).toBe(f.item("Add row above"));
      await userEvent.keyboard("{ArrowDown}");
      expect(document.activeElement).toBe(f.item("Add row below"));
      await userEvent.keyboard("{ArrowUp}{ArrowUp}");
      expect(document.activeElement).toBe(f.item("Delete table"));
      await userEvent.keyboard("{Home}{ArrowDown}{Enter}");
      expect(f.md()).toBe("| a | b |\n| --- | --- |\n| 1 | 2 |\n| | |\n| 3 | 4 |");
      await openGrip(f, 3, 1, "row");
      await userEvent.keyboard("{Escape}");
      await expect.poll(f.menuOpen).toBe(false);
      expect(escapes).toBe(0);
      expect(document.activeElement).toBe(f.pm);
      expect(selectedCells(f)).toEqual(["3", "4"]);
      // ⌫ on the row its grip selected deletes the row.
      await userEvent.keyboard("{Backspace}");
      expect(f.md()).toBe("| a | b |\n| --- | --- |\n| 1 | 2 |\n| | |");
    } finally {
      document.removeEventListener("keydown", count);
    }
  });

  it("after Esc the grips stay at the pressed cell while its column is selected", async () => {
    const f = await field("| a | b |\n| --- | --- |\n| 1 | 2 |\n| 3 | 4 |");
    await openGrip(f, 1, 0, "col");
    expect(f.shown("row")).toBe(false);
    await userEvent.keyboard("{Escape}");
    await hover(away());
    await expect.poll(() => f.shown("row")).toBe(true);
    const cell = cellEl(f, 1, 0).getBoundingClientRect();
    const row = f.grip("row").getBoundingClientRect();
    expect(Math.abs(row.top + row.height / 2 - (cell.top + cell.height / 2))).toBeLessThanOrEqual(1);
  });

  it("⌫ after the selection moved on is the cell's own (it deletes a character)", async () => {
    const f = await field(TABLE);
    await openGrip(f, 1, 0, "col");
    await userEvent.keyboard("{Escape}");
    await caretIn(f.el, 1, 1);
    await userEvent.keyboard("{Backspace}");
    expect(f.md()).toBe("| a | b |\n| --- | --- |\n| 1 | |");
  });
});

describe("the grips in the compact editor (380 px, scrolls past 240 px)", () => {
  const COMPACT = "width:380px;max-height:240px;overflow-y:auto;margin:120px 0 0 40px";

  it("the column grip stays at the top of the field once the table's top is scrolled out of it", async () => {
    const rows = Array.from({ length: 20 }, (_, i) => `| r${i} | x |`).join("\n");
    const f = await field(`| a | b |\n| --- | --- |\n${rows}`, COMPACT);
    const scroller = f.el.parentElement!;
    scroller.scrollTop = 300;
    await hover(cellEl(f, 16, 1));
    await expect.poll(() => f.shown("col")).toBe(true);
    const top = scroller.getBoundingClientRect().top;
    const col = f.grip("col").getBoundingClientRect();
    expect(Math.abs(col.top + col.height / 2 - top)).toBeLessThanOrEqual(1);
    const cell = cellEl(f, 16, 1).getBoundingClientRect();
    const row = f.grip("row").getBoundingClientRect();
    expect(Math.abs(row.top + row.height / 2 - (cell.top + cell.height / 2))).toBeLessThanOrEqual(1);
    // A row scrolled out of the field hides its grip.
    scroller.scrollTop = 0;
    await expect.poll(() => f.shown("row")).toBe(false);
  });

  it("over a wide table scrolled sideways the grips stay inside its visible part", async () => {
    const head = Array.from({ length: 10 }, (_, i) => `column ${i}`);
    const f = await field(`Intro.\n\n| ${head.join(" | ")} |\n|${" --- |".repeat(10)}\n|${" v |".repeat(10)}`, COMPACT);
    const wrapper = f.el.querySelector<HTMLElement>(".tableWrapper")!;
    expect(wrapper.scrollWidth).toBeGreaterThan(wrapper.clientWidth);
    wrapper.scrollLeft = wrapper.scrollWidth;
    await hover(cellEl(f, 1, 9));
    await expect.poll(() => f.shown("col")).toBe(true);
    const box = wrapper.getBoundingClientRect();
    const row = f.grip("row").getBoundingClientRect();
    expect(Math.abs(row.left + row.width / 2 - box.left)).toBeLessThanOrEqual(1);
    const col = f.grip("col").getBoundingClientRect();
    expect(col.left).toBeGreaterThanOrEqual(box.left);
    expect(col.right).toBeLessThanOrEqual(box.right);
    // The hovered column scrolled out of view: its grip hides.
    wrapper.scrollLeft = 0;
    await expect.poll(() => f.shown("col")).toBe(false);
  });
});

describe("the edge strips", () => {
  it("the right strip adds a column at the end, the bottom strip a row at the end, the caret in the new cell", async () => {
    const f = await field(`${TABLE}\n\nNext.`);
    const col = f.el.querySelector<HTMLElement>(".table-add-col")!;
    const row = f.el.querySelector<HTMLElement>(".table-add-row")!;
    const away = document.createElement("div");
    away.style.height = "40px";
    document.body.append(away);
    outside.push(away);
    await userEvent.hover(away);
    await expect.poll(() => getComputedStyle(col).opacity).toBe("0");
    await userEvent.hover(f.el.querySelector("td")!);
    await expect.poll(() => getComputedStyle(col).opacity).toBe("1");
    await userEvent.click(col);
    expect(document.activeElement).toBe(f.pm);
    await userEvent.keyboard("c");
    expect(f.md()).toBe("| a | b | c |\n| --- | --- | --- |\n| 1 | 2 | |\n\nNext.");
    await userEvent.click(row);
    await userEvent.keyboard("3");
    expect(f.md()).toBe("| a | b | c |\n| --- | --- | --- |\n| 1 | 2 | |\n| 3 | | |\n\nNext.");
  });

  it("a strip's action is one undo step", async () => {
    const f = await field(TABLE);
    await userEvent.click(f.el.querySelector<HTMLElement>(".table-add-col")!);
    expect(f.md()).toBe("| a | b | |\n| --- | --- | --- |\n| 1 | 2 | |");
    await userEvent.keyboard(`{${mod()}>}z{/${mod()}}`);
    expect(f.md()).toBe(TABLE);
  });

  it("a strip works on a field without the focus", async () => {
    const f = await field(`Intro.\n\n${TABLE}`);
    f.pm.blur();
    await userEvent.click(f.el.querySelector<HTMLElement>(".table-add-row")!);
    expect(document.activeElement).toBe(f.pm);
    await userEvent.keyboard("3");
    expect(f.md()).toBe(`Intro.\n\n${TABLE}\n| 3 | |`);
  });
});
