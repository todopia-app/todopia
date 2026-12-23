import { expect, test, type CDPSession, type Locator, type Page } from "@playwright/test";
import {
  altDrag,
  blur,
  createList,
  createSublist,
  createTasksIn,
  frame,
  groupBy,
  indicator,
  listRow,
  modKey,
  openListMenu,
  outline,
  pointIn,
  scroller,
  sidebar,
  showLists,
  signedInPage,
  startDrag,
  taskRow,
  undo,
} from "./session";
import { drawn } from "../e2e/clock";

// Drag-and-drop in the sidebar (spec M2b §5.4): the real mouse (`page.mouse`) and touch (CDP touch
// events) against the real server. A drag ends in exactly one command, so one ⌘Z undoes it.

/**
 * Lets go of the pressed row mid-drag: a focused row and the selected one stay mounted (M4c A28). While
 * the button is down no focus changes the selection (ADR 0023: a `focusin` during a mouse press is the
 * press's, ignored), so the row is blurred and `j` moves the selection, and the focus with it, to the next row.
 */
async function letGo(page: Page) {
  await blur(page);
  await page.keyboard.press("j");
}

test("tasks: reorder in a list, move into a list and onto a collapsed one; the drop swallows its click; ⌘Z restores", { tag: "@smoke" }, async ({
  browser,
}) => {
  const { page } = await signedInPage(browser);
  await createList(page, "Work");
  await createList(page, "Home");
  await createTasksIn(page, "Inbox", ["A", "B", "C"]);
  await expect.poll(() => outline(page)).toEqual(["Inbox", "• A", "• B", "• C", "Work", "Home", "New list"]);

  // Reorder: A after C. The line shows where; releasing over C's title does not start a rename.
  const drag = await startDrag(page, taskRow(page, "A"));
  await drag.over(taskRow(page, "C"), 0.8);
  await expect(indicator(page)).toHaveCount(1);
  await expect(taskRow(page, "A")).toHaveCSS("opacity", "0"); // the source row lifts out (the ghost stands for it), the rest make room
  await drag.drop();
  await expect(scroller(page)).not.toHaveAttribute("data-drop", /.*/);
  await expect.poll(() => outline(page)).toEqual(["Inbox", "• B", "• C", "• A", "Work", "Home", "New list"]);
  await expect(page.getByRole("textbox", { name: "Task title" })).toHaveCount(0);
  await undo(page);
  await expect.poll(() => outline(page)).toEqual(["Inbox", "• A", "• B", "• C", "Work", "Home", "New list"]);

  // Into another list: onto its row; releasing over the name does not collapse the list (a drag swallows the click).
  let d = await startDrag(page, taskRow(page, "B"));
  await d.over(listRow(page, "Work"));
  await expect(sidebar(page).locator(".inside")).toHaveCount(1);
  await d.drop();
  await expect.poll(() => outline(page)).toEqual(["Inbox", "• A", "• C", "Work", "• B", "Home", "New list"]);
  await expect(listRow(page, "Work").getByRole("button", { name: "Collapse Work" })).toBeVisible(); // the drop's click collapsed nothing
  await undo(page);
  await expect.poll(() => outline(page)).toEqual(["Inbox", "• A", "• B", "• C", "Work", "Home", "New list"]);

  // Onto a collapsed list's header: it gets the task (and its count) without opening.
  await listRow(page, "Home").getByRole("button", { name: "Collapse Home" }).click();
  d = await startDrag(page, taskRow(page, "C"));
  await d.over(listRow(page, "Home"));
  await d.drop();
  await expect.poll(() => outline(page)).toEqual(["Inbox", "• A", "• B", "Work", "Home", "New list"]);
  await expect(listRow(page, "Home").locator(".count")).toHaveText(/^1\s?open$/);
  await listRow(page, "Home").getByRole("button", { name: "Expand Home" }).click();
  await expect.poll(() => outline(page)).toEqual(["Inbox", "• A", "• B", "Work", "Home", "• C", "New list"]);
  await undo(page); // the expand is an effect command, not on the undo stack: this undoes the move
  await expect.poll(() => outline(page)).toEqual(["Inbox", "• A", "• B", "• C", "Work", "Home", "New list"]);
  await page.context().close();
});

test("⌥-drag of a row into another list copies it; ⌘Z removes the copy", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createList(page, "Work");
  await createTasksIn(page, "Inbox", ["A", "B"]);
  await expect.poll(() => outline(page)).toEqual(["Inbox", "• A", "• B", "Work", "New list"]);
  await altDrag(page, taskRow(page, "A"), listRow(page, "Work"));
  // The original stays where it is; the copy lands in Work, with nothing left lifted or dimmed.
  await expect.poll(() => outline(page)).toEqual(["Inbox", "• A", "• B", "Work", "• A", "New list"]);
  await expect(scroller(page)).not.toHaveClass(/copying/);
  await expect(page.locator("aside[data-surface=sidebar] .lifted, aside[data-surface=sidebar] .gap")).toHaveCount(0);
  await undo(page);
  await expect.poll(() => outline(page)).toEqual(["Inbox", "• A", "• B", "Work", "New list"]);
  await page.context().close();
});

test("lists: before, after and inside another list; into its own child does nothing", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  for (const name of ["Alpha", "Beta", "Gamma"]) await createList(page, name);
  await expect.poll(() => outline(page)).toEqual(["Inbox", "Alpha", "Beta", "Gamma", "New list"]);

  // Before Alpha.
  let d = await startDrag(page, listRow(page, "Gamma"));
  await d.over(listRow(page, "Alpha"), 0.1);
  await expect(sidebar(page).locator(".gap")).toHaveCount(1); // the free row the drop opens
  await d.drop();
  await expect.poll(() => outline(page)).toEqual(["Inbox", "Gamma", "Alpha", "Beta", "New list"]);
  await expect(listRow(page, "Gamma").getByRole("button", { name: "Collapse Gamma" })).toBeVisible(); // the drop's click collapsed nothing

  // After Beta.
  d = await startDrag(page, listRow(page, "Alpha"));
  await d.over(listRow(page, "Beta"), 0.9);
  await d.drop();
  await expect.poll(() => outline(page)).toEqual(["Inbox", "Gamma", "Beta", "Alpha", "New list"]);

  // Inside Gamma (the middle of its row).
  d = await startDrag(page, listRow(page, "Alpha"));
  await d.over(listRow(page, "Gamma"));
  await expect(sidebar(page).locator(".inside")).toHaveCount(1);
  await d.drop();
  await expect.poll(() => outline(page)).toEqual(["Inbox", "Gamma", "  Alpha", "Beta", "New list"]);
  await undo(page);
  await expect.poll(() => outline(page)).toEqual(["Inbox", "Gamma", "Beta", "Alpha", "New list"]);
  await page.keyboard.press(`${await modKey(page)}+Shift+z`);
  await expect.poll(() => outline(page)).toEqual(["Inbox", "Gamma", "  Alpha", "Beta", "New list"]);

  // Gamma into its own child: not allowed; nothing is written, so there is nothing to undo.
  await createSublist(page, "Alpha", "Deep");
  await expect.poll(() => outline(page)).toEqual(["Inbox", "Gamma", "  Alpha", "    Deep", "Beta", "New list"]);
  for (const child of ["Alpha", "Deep"]) {
    d = await startDrag(page, listRow(page, "Gamma"));
    await d.over(listRow(page, child));
    await expect(scroller(page)).toHaveAttribute("data-drop", "none");
    await expect(scroller(page)).toHaveClass(/blocked/);
    await expect(indicator(page)).toHaveCount(0);
    await d.drop();
    await expect.poll(() => outline(page)).toEqual(["Inbox", "Gamma", "  Alpha", "    Deep", "Beta", "New list"]);
  }
  // The Inbox neither moves nor takes a list before it.
  d = await startDrag(page, listRow(page, "Beta"));
  await d.over(listRow(page, "Inbox"), 0.1);
  await expect(scroller(page)).toHaveAttribute("data-drop", "none");
  await d.drop();
  await expect.poll(() => outline(page)).toEqual(["Inbox", "Gamma", "  Alpha", "    Deep", "Beta", "New list"]);
  const inboxFrom = await pointIn(listRow(page, "Inbox"));
  await page.mouse.move(inboxFrom.x, inboxFrom.y);
  await page.mouse.down();
  await page.mouse.move(inboxFrom.x, inboxFrom.y + 60, { steps: 6 });
  await expect(scroller(page)).not.toHaveAttribute("data-drop", /.*/);
  await page.mouse.up();
  await page.context().close();
});

test("Priority mode: dropping a task into a group sets its priority (the checkbox tone); ⌘Z undoes it", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Plan", "Other"]);
  await groupBy(page, "Priority");
  const group = (label: string) => sidebar(page).locator("[data-key^='g:']").filter({ hasText: new RegExp(`^\\s*${label}`) });
  // The checkbox carries `--tone: var(--pop-<hue>-ink)` while the task has a priority.
  const tone = async (title: string) => (await taskRow(page, title).locator("label").first().getAttribute("style")) ?? "";
  await expect(group("High")).toBeVisible();
  expect(await tone("Plan")).not.toContain("--tone");

  let d = await startDrag(page, taskRow(page, "Plan"));
  await d.over(group("High"));
  await expect(sidebar(page).locator(".inside")).toHaveCount(1);
  await d.drop();
  await expect.poll(() => tone("Plan")).toContain("--pop-red-ink");
  expect(await tone("Other")).not.toContain("--tone");
  // It sits under High now (the groups are High, Medium, Low, None, in that order).
  await expect.poll(() => outline(page)).toEqual(["High 1", "• Plan", "Medium", "Low", "None 1", "• Other"]);

  // Onto the Low group header, from High.
  d = await startDrag(page, taskRow(page, "Plan"));
  await d.over(group("Low"));
  await d.drop();
  await expect.poll(() => tone("Plan")).toContain("--pop-blue-ink");

  // Onto a task row of the None group ("• Other"): a task row of a group counts as that group.
  d = await startDrag(page, taskRow(page, "Plan"));
  await d.over(taskRow(page, "Other"));
  await d.drop();
  await expect.poll(() => tone("Plan")).not.toContain("--tone");
  await expect.poll(() => outline(page)).toEqual(["High", "Medium", "Low", "None 2", "• Plan", "• Other"]);

  await undo(page);
  await expect.poll(() => tone("Plan")).toContain("--pop-blue-ink");
  await undo(page);
  await expect.poll(() => tone("Plan")).toContain("--pop-red-ink");
  await undo(page);
  await expect.poll(() => tone("Plan")).not.toContain("--tone");
  await page.context().close();
});

test("Esc mid-drag cancels: nothing is written and the key goes no further", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["A", "B"]);
  await createList(page, "Work");
  const before = ["Inbox", "• A", "• B", "Work", "New list"];
  await expect.poll(() => outline(page)).toEqual(before);
  await page.evaluate(() => {
    (window as unknown as { escapes: number }).escapes = 0;
    document.addEventListener("keydown", (e) => e.key === "Escape" && (window as unknown as { escapes: number }).escapes++);
  });
  const escapes = () => page.evaluate(() => (window as unknown as { escapes: number }).escapes);

  const d = await startDrag(page, taskRow(page, "A"));
  await d.over(listRow(page, "Work"));
  await expect(sidebar(page).locator(".inside")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(scroller(page)).not.toHaveAttribute("data-drop", /.*/);
  await expect(indicator(page)).toHaveCount(0);
  expect(await escapes()).toBe(0); // swallowed in the capture phase: the Shell never sees it
  // Releasing the pointer afterwards drops nothing, and its click toggles nothing.
  await d.drop();
  await frame(page);
  await expect.poll(() => outline(page)).toEqual(before);
  await expect(listRow(page, "Work").getByRole("button", { name: "Collapse Work" })).toBeVisible(); // the released pointer's click collapsed nothing
  await expect(page.getByRole("textbox", { name: "Task title" })).toHaveCount(0);

  await page.keyboard.press("Escape"); // outside a drag the key travels as usual
  expect(await escapes()).toBe(1);
  await undo(page); // nothing was written by the drag: this undoes the list creation
  await expect.poll(() => outline(page)).toEqual(["Inbox", "• A", "• B", "New list"]);
  await page.context().close();
});

test("the dragged task vanishing (trashed in another tab) cancels the drag: nothing is dropped", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createList(page, "Work");
  await createTasksIn(page, "Inbox", ["A", "B"]);
  await expect.poll(() => outline(page)).toEqual(["Inbox", "• A", "• B", "Work", "New list"]);
  const other = await page.context().newPage();
  await other.goto("/app/");
  await expect(taskRow(other, "A")).toBeVisible();

  const d = await startDrag(page, taskRow(page, "A"));
  await d.over(listRow(page, "Work"));
  await expect(sidebar(page).locator(".inside")).toHaveCount(1);
  // The other tab deletes A while it is being dragged.
  await taskRow(other, "A").getByRole("button", { name: "A", exact: true }).click({ button: "right" });
  await other.getByRole("menuitem", { name: "Delete task", exact: true }).click();
  await expect(taskRow(page, "A")).toHaveCount(0);
  await expect(scroller(page)).not.toHaveAttribute("data-drop", /.*/);
  await expect(indicator(page)).toHaveCount(0);
  await d.drop();
  await frame(page);
  await expect.poll(() => outline(page)).toEqual(["Inbox", "• B", "Work", "New list"]);
  await page.context().close();
});

test("a press on the checkbox, the chevron, the delete button or a rename input never drags", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createList(page, "Work");
  await createTasksIn(page, "Inbox", ["Task one", "Task two"]);
  const before = ["Inbox", "• Task one", "• Task two", "Work", "New list"];
  await expect.poll(() => outline(page)).toEqual(before);
  const notDragging = () => expect(scroller(page)).not.toHaveAttribute("data-drop", /.*/);

  /** Presses on `el`, moves 60 px down over the rows below and releases there. */
  async function pressAndMove(el: Locator) {
    const box = (await el.boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y + 60, { steps: 8 });
    await frame(page);
    await notDragging();
    await expect(indicator(page)).toHaveCount(0);
    await page.mouse.up();
  }

  await pressAndMove(taskRow(page, "Task one").getByRole("checkbox"));
  await pressAndMove(listRow(page, "Inbox").getByRole("button", { name: "Collapse Inbox" }));
  await taskRow(page, "Task one").hover();
  await pressAndMove(taskRow(page, "Task one").getByRole("button", { name: "Delete Task one" }));
  await expect.poll(() => outline(page)).toEqual(before); // no drop, no toggle, no collapse, no delete

  // In a rename input a press-and-drag selects text.
  await taskRow(page, "Task one").getByRole("button", { name: "Task one", exact: true }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Rename", exact: true }).click();
  const input = page.getByRole("textbox", { name: "Task title" });
  await expect(input).toBeFocused();
  await input.evaluate((el: HTMLInputElement) => el.setSelectionRange(0, 0));
  const box = (await input.boundingBox())!;
  await page.mouse.move(box.x + 4, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 50, box.y + box.height / 2 + 50, { steps: 8 }); // right and down over the rows below
  await frame(page);
  await notDragging();
  await page.mouse.up();
  expect(await input.evaluate((el: HTMLInputElement) => el.selectionEnd! - el.selectionStart!)).toBeGreaterThan(0);
  await expect(input).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(input).toHaveCount(0);

  // The same in a list's rename input (a click on a list's name collapses it: Rename is the menu's).
  await openListMenu(page, "Work");
  await page.getByRole("menuitem", { name: "Rename", exact: true }).click();
  const listInput = page.getByRole("textbox", { name: "List name" });
  await expect(listInput).toBeFocused();
  await listInput.evaluate((el: HTMLInputElement) => el.setSelectionRange(0, 0));
  const lbox = (await listInput.boundingBox())!;
  await page.mouse.move(lbox.x + 4, lbox.y + lbox.height / 2);
  await page.mouse.down();
  await page.mouse.move(lbox.x + 40, lbox.y + 40, { steps: 8 });
  await frame(page);
  await notDragging();
  await page.mouse.up();
  expect(await listInput.evaluate((el: HTMLInputElement) => el.selectionEnd! - el.selectionStart!)).toBeGreaterThan(0);
  await page.keyboard.press("Escape");
  await expect.poll(() => outline(page)).toEqual(before);
  await page.context().close();
});

test("auto-scroll unmounts the source row; the drop and the cancel still end cleanly", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await page.setViewportSize({ width: 1000, height: 600 });
  const titles = Array.from({ length: 150 }, (_, i) => `Task ${String(i + 1).padStart(3, "0")}`);
  await createTasksIn(page, "Inbox", titles);
  const list = scroller(page);
  const scrollTo = (top: number) => list.evaluate((el, t) => (el.scrollTop = t), top);
  const scrollTop = () => list.evaluate((el) => el.scrollTop);
  await scrollTo(0);
  await expect(taskRow(page, "Task 001")).toBeVisible();

  const view = (await list.boundingBox())!;
  // Drag Task 001 into the bottom zone, hold until it is far out of the window (its row unmounted).
  let d = await startDrag(page, taskRow(page, "Task 001"));
  await letGo(page); // the press focused and selected the row, and such a row stays mounted: let go of both
  await d.at(view.x + 100, view.y + view.height - 8);
  await expect.poll(scrollTop, { timeout: 15_000 }).toBeGreaterThan(2500);
  await expect(taskRow(page, "Task 001")).toHaveCount(0);
  expect(await page.locator("[data-task-id]").count()).toBeLessThan(110);
  // The end: 152 rows (each 32 px plus the 2 px gap) and the bottom padding, less the viewport.
  const end = () => list.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop);
  await expect.poll(end, { timeout: 15_000 }).toBeLessThanOrEqual(1);
  // Out of the zone, over the last rows, below Task 149.
  await d.over(taskRow(page, "Task 149"), 0.8);
  await expect(indicator(page)).toHaveCount(1);
  await d.drop();
  await expect(scroller(page)).not.toHaveAttribute("data-drop", /.*/);
  await expect(taskRow(page, "Task 001")).toBeVisible();
  expect((await outline(page)).slice(-4)).toEqual(["• Task 149", "• Task 001", "• Task 150", "New list"]);
  await undo(page);
  await scrollTo(0);
  await expect(taskRow(page, "Task 001")).toBeVisible();
  expect((await outline(page)).slice(0, 3)).toEqual(["Inbox", "• Task 001", "• Task 002"]);

  // The same with Esc after the source is gone: nothing is written.
  d = await startDrag(page, taskRow(page, "Task 002"));
  await letGo(page);
  await d.at(view.x + 100, view.y + view.height - 8);
  await expect.poll(scrollTop, { timeout: 15_000 }).toBeGreaterThan(2500);
  await expect(taskRow(page, "Task 002")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(scroller(page)).not.toHaveAttribute("data-drop", /.*/);
  await d.drop();
  await scrollTo(0);
  await expect(taskRow(page, "Task 001")).toBeVisible();
  expect((await outline(page)).slice(0, 4)).toEqual(["Inbox", "• Task 001", "• Task 002", "• Task 003"]);
  await page.context().close();
});

// Touch: a hold of 300 ms starts the drag; moving further than 8 px before that is a scroll.

async function touchContext(browser: import("@playwright/test").Browser) {
  const { page: desktop } = await signedInPage(browser);
  const context = await browser.newContext({ baseURL: desktop.url(), isMobile: true, hasTouch: true, viewport: { width: 700, height: 800 } });
  await context.addCookies(await desktop.context().cookies());
  const page = await context.newPage();
  await page.goto("/app/");
  await expect(page.locator("[data-testid=shell]")).toBeVisible();
  await expect(sidebar(page).getByRole("status")).toHaveCount(0);
  await showLists(page);
  expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches)).toBe(true);
  const cdp = await context.newCDPSession(page);
  return { page, cdp, context, desktop };
}

const touch = (cdp: CDPSession, type: "touchStart" | "touchMove" | "touchEnd", x?: number, y?: number) =>
  cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x: x!, y: y! }] });

test("touch: hold 300 ms then move reorders; a quick swipe scrolls the sidebar instead", async ({ browser }) => {
  const { page, cdp, context, desktop } = await touchContext(browser);
  await createTasksIn(page, "Inbox", Array.from({ length: 30 }, (_, i) => `Task ${String(i + 1).padStart(2, "0")}`));
  const list = scroller(page);
  await list.evaluate((el) => (el.scrollTop = 0));
  await expect(taskRow(page, "Task 01")).toBeVisible();
  const head = ["Inbox", "• Task 01", "• Task 02", "• Task 03", "• Task 04"];
  await expect.poll(async () => (await outline(page)).slice(0, 5)).toEqual(head);

  // A swipe: moves past the slop at once, long before the hold. The list scrolls; nothing is dragged or moved.
  const from = await pointIn(taskRow(page, "Task 04"), 0.5, 100);
  await touch(cdp, "touchStart", from.x, from.y);
  for (let i = 1; i <= 8; i++) {
    await touch(cdp, "touchMove", from.x, from.y - i * 30);
    await frame(page);
  }
  await expect(scroller(page)).not.toHaveAttribute("data-drop", /.*/);
  await drawn(page, 10);
  await touch(cdp, "touchEnd"); // a finger at rest when it lifts: no fling that would eat the next touch
  await expect.poll(() => list.evaluate((el) => el.scrollTop)).toBeGreaterThan(100);
  await list.evaluate((el) => (el.scrollTop = 0));
  await expect(taskRow(page, "Task 01")).toBeVisible();
  await expect.poll(async () => (await outline(page)).slice(0, 5)).toEqual(head);

  // A hold, then a move: Task 01 goes below Task 03.
  const press = await pointIn(taskRow(page, "Task 01"), 0.5, 100);
  await page.clock.install();
  await touch(cdp, "touchStart", press.x, press.y);
  await page.clock.runFor(400); // the hold (300 ms) has elapsed
  await touch(cdp, "touchMove", press.x, press.y + 6);
  await expect(scroller(page)).toHaveAttribute("data-drop", /ok|none/);
  const to = await pointIn(taskRow(page, "Task 03"), 0.8, 100);
  for (let i = 1; i <= 8; i++) {
    await touch(cdp, "touchMove", press.x + ((to.x - press.x) * i) / 8, press.y + ((to.y - press.y) * i) / 8);
    await frame(page);
  }
  await frame(page);
  await expect(indicator(page)).toHaveCount(1);
  await touch(cdp, "touchEnd");
  await expect(scroller(page)).not.toHaveAttribute("data-drop", /.*/);
  await expect.poll(async () => (await outline(page)).slice(0, 5)).toEqual(["Inbox", "• Task 02", "• Task 03", "• Task 01", "• Task 04"]);
  await expect(page.getByRole("textbox", { name: "Task title" })).toHaveCount(0);

  // A touch that lets go before the hold is a tap: it opens the editor, it does not drag.
  const tap = await pointIn(taskRow(page, "Task 04"), 0.5, 100);
  await touch(cdp, "touchStart", tap.x, tap.y);
  await touch(cdp, "touchEnd");
  await expect(page.getByRole("dialog", { name: "Task 04" }).getByRole("textbox", { name: "Task title" })).toHaveValue("Task 04");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Task 04" })).toHaveCount(0);

  // The row's ⋯ button is not a handle: a hold on it, then a move, drags nothing.
  const more = await pointIn(taskRow(page, "Task 02").getByRole("button", { name: "More actions for Task 02" }), 0.5, 10);
  await touch(cdp, "touchStart", more.x, more.y);
  await page.clock.runFor(400);
  await touch(cdp, "touchMove", more.x, more.y + 6);
  await touch(cdp, "touchMove", more.x - 20, more.y + 60);
  await frame(page);
  await expect(scroller(page)).not.toHaveAttribute("data-drop", /.*/);
  await touch(cdp, "touchEnd");
  await expect(scroller(page)).not.toHaveAttribute("data-drop", /.*/);
  await context.close();
  await desktop.context().close();
});
