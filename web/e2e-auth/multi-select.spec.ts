import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  addDays,
  bar,
  blur,
  calendar,
  createAllDayTask,
  createList,
  createTasksIn,
  createTimedTasks,
  dayColumn,
  frame,
  leftDate,
  listRow,
  modClick,
  openTrash,
  outline,
  ribbon,
  selectedCount,
  selectedRow,
  selectionBar,
  signedInPage,
  sidebar,
  startDrag,
  taskRow,
  trashPanel,
  undo,
} from "./session";

// Multi-selection in the real app (spec 2026-11-18-multi-select §11): a day picked by its label and
// moved with `shift+→`, ⌘-clicks and the bar's Delete with the trash and the Undo, a rubber band and a
// group drag on the calendar, and a Shift-click range of sidebar rows dragged into another list. Runs in
// Chromium (`auth`) and in WebKit (`auth-webkit`: Safari focuses nothing on a click, so every press
// selects by itself, ADR 0023). Every test starts from its own `signedInPage` (a fresh user).

const WIDTH = 1440;
const HEIGHT = 900;

const box = async (l: Locator) => (await l.boundingBox())!;
const titleButton = (page: Page, title: string) => taskRow(page, title).getByRole("button", { name: title, exact: true }).first();
const dateLabel = (page: Page, date: string) => calendar(page).locator(`.date-cell[data-date="${date}"] .date-label`);

/** The title `createTimedTasks` gives the `n`th task of `date`. */
const titled = (date: string, n = 1, prefix = "Card") => `${prefix} ${date} #${n}`;

/** The grid scrolled so 08:00 is at its top (1 px a minute), and one day column's width. */
async function prepare(page: Page): Promise<number> {
  await ribbon(page).evaluate((el) => (el.scrollTop = 480));
  await frame(page);
  return (await box(calendar(page).locator(".date-cell").first())).width;
}

/** The card `title` on `date`, starting at `minute` (its `--start-min`). */
async function expectCard(page: Page, date: string, title: string, minute: number) {
  const c = dayColumn(page, date).locator(".card").filter({ hasText: title });
  await expect(c).toHaveCount(1, { timeout: 10_000 });
  await expect.poll(() => c.evaluate((el) => (el as HTMLElement).style.getPropertyValue("--start-min")), { timeout: 10_000 }).toBe(String(minute));
}

/** The ISO date of the day column the header bar `title` starts in (read off where its left edge sits under the date row). */
async function barDay(page: Page, title: string): Promise<string | undefined> {
  const b = await box(bar(page, title));
  const cells = await calendar(page)
    .locator(".date-cell[data-date]")
    .evaluateAll((els) => els.map((e) => ({ date: (e as HTMLElement).dataset.date!, ...e.getBoundingClientRect().toJSON() })));
  return cells.find((c) => b.x + 4 >= c.x && b.x + 4 < c.x + c.width)?.date;
}

test("select a day by its label, shift+→ moves everything to the next day, ⌘Z restores it", async ({ browser }) => {
  const { page, workspaceId } = await signedInPage(browser);
  await page.setViewportSize({ width: WIDTH, height: HEIGHT });
  await blur(page);
  await expect.poll(() => leftDate(page)).toBeDefined();
  const d0 = (await leftDate(page))!;
  const d1 = addDays(d0, 1);
  await createAllDayTask(page, workspaceId, "Bar", d0);
  await createTimedTasks(page, workspaceId, [{ date: d0, minute: 540, dur: 60 }, { date: d0, minute: 840, dur: 60 }], "Card");
  await expect(calendar(page).locator(".card")).toHaveCount(2);
  await expect(calendar(page).locator(".bar")).toHaveCount(1);
  await expect(page.locator('[data-sync="synced"]')).toBeAttached();
  const early = titled(d0, 1);
  const late = titled(d0, 2);

  // The label selects the day's three items (the bar and both cards).
  await dateLabel(page, d0).click();
  await expect.poll(() => selectedCount(page)).toBe(3);
  await expect(calendar(page).locator(".card.in-set")).toHaveCount(2);
  await expect(calendar(page).locator(".bar.in-set")).toHaveCount(1);

  // One day later, all of them, in one step: the cards on d1 at the same times, the bar from d1.
  await page.keyboard.press("Shift+ArrowRight");
  await expectCard(page, d1, early, 540);
  await expectCard(page, d1, late, 840);
  await expect(dayColumn(page, d0).locator(".card")).toHaveCount(0);
  await expect.poll(() => barDay(page, "Bar")).toBe(d1);

  // ⌘Z puts all three back.
  await undo(page);
  await expectCard(page, d0, early, 540);
  await expectCard(page, d0, late, 840);
  await expect(dayColumn(page, d1).locator(".card")).toHaveCount(0);
  await expect.poll(() => barDay(page, "Bar")).toBe(d0);
  await page.context().close();
});

test("what the person sees is what is selected: a ⌘-click outlines a lone bar; a click's unseen selection is not added; a tinted row is (owner bugs)", async ({ browser }) => {
  const { page, workspaceId } = await signedInPage(browser);
  await page.setViewportSize({ width: WIDTH, height: HEIGHT });
  await blur(page);
  await expect.poll(() => leftDate(page)).toBeDefined();
  const d0 = (await leftDate(page))!;
  await createAllDayTask(page, workspaceId, "Bar", d0);
  await createTimedTasks(page, workspaceId, [{ date: d0, minute: 540, dur: 60 }], "Card");
  await createTasksIn(page, "Inbox", ["Row"]);
  await blur(page);
  const theCard = calendar(page).locator(".card").filter({ hasText: titled(d0) });
  await expect(theCard).toHaveCount(1);
  await expect(bar(page, "Bar")).toHaveCount(1);
  await prepare(page);

  // Bug 2: with nothing selected, a ⌘-click on a bar selects it and shows it.
  await modClick(page, bar(page, "Bar").locator("[data-task-open]"));
  await expect(bar(page, "Bar")).toHaveClass(/in-set/);
  await modClick(page, bar(page, "Bar").locator("[data-task-open]"));
  await expect(bar(page, "Bar")).not.toHaveClass(/in-set/);

  // Bug 1: a plain click selects the bar unseen (it opens the editor; no outline after a click, A22); the
  // ⌘-click on the card that follows selects the card alone.
  await bar(page, "Bar").locator("[data-task-open]").click();
  await expect(page.getByRole("textbox", { name: "Task title" })).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("textbox", { name: "Task title" })).toHaveCount(0);
  await expect(bar(page, "Bar")).not.toHaveClass(/in-set/);
  await modClick(page, theCard.locator("[data-task-open]"));
  await expect(theCard).toHaveClass(/in-set/);
  await expect(bar(page, "Bar")).not.toHaveClass(/in-set/);
  await expect.poll(() => selectedCount(page)).toBe(0); // one item: no selection bar
  // What is outlined `Esc` clears, a lone marked item as a set (owner bug 2026-11-22).
  await page.keyboard.press("Escape");
  await expect(theCard).not.toHaveClass(/in-set/);

  // A sidebar row's single selection is seen (its tint): the ⌘-click on the card joins it.
  await titleButton(page, "Row").click();
  await page.keyboard.press("Escape");
  await expect(selectedRow(page)).toHaveText(["Row"]);
  await modClick(page, theCard.locator("[data-task-open]"));
  await expect.poll(() => selectedCount(page)).toBe(2);
  await page.context().close();
});

test("⌘-click three tasks, the bar's Delete trashes them, the trash holds three, Undo brings them back", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["A", "B", "C", "D"]);
  await expect.poll(() => outline(page)).toEqual(["Inbox", "• A", "• B", "• C", "• D", "New list"]);

  await modClick(page, titleButton(page, "A"));
  await modClick(page, titleButton(page, "B"));
  await expect.poll(() => selectedCount(page)).toBe(2); // the bar shows from two items on
  await modClick(page, titleButton(page, "C"));
  await expect.poll(() => selectedCount(page)).toBe(3);
  await expect(page.getByRole("textbox", { name: "Task title" })).toHaveCount(0); // a ⌘-click opens no editor

  await selectionBar(page).getByRole("button", { name: "Delete 3 tasks", exact: true }).click();
  await expect.poll(() => outline(page)).toEqual(["Inbox", "• D", "New list"]);
  await expect.poll(() => selectedCount(page)).toBe(0); // the set is gone with its tasks

  await openTrash(page);
  const entries = trashPanel(page).getByRole("listitem");
  await expect(entries).toHaveCount(3); // one entry per deleted task
  for (const title of ["A", "B", "C"]) await expect(trashPanel(page).getByRole("listitem").filter({ hasText: `“${title}”` })).toHaveCount(1);

  // One ⌘Z brings the three back (the step was one).
  await undo(page);
  await expect(entries).toHaveCount(0);
  await trashPanel(page).getByRole("button", { name: "Close trash" }).click();
  await expect.poll(() => outline(page)).toEqual(["Inbox", "• A", "• B", "• C", "• D", "New list"]);
  await page.context().close();
});

test("Shift+drag a band over two cards, drag one of them a day right: both move", async ({ browser }) => {
  const { page, workspaceId } = await signedInPage(browser);
  await page.setViewportSize({ width: WIDTH, height: HEIGHT });
  await blur(page);
  await expect.poll(() => leftDate(page)).toBeDefined();
  const d0 = (await leftDate(page))!;
  const d1 = addDays(d0, 1);
  const d2 = addDays(d0, 2);
  // A card on each of two days, one above the other: a band from above the first to under the second crosses both.
  await createTimedTasks(page, workspaceId, [{ date: d0, minute: 600, dur: 60 }], "Card");
  await createTimedTasks(page, workspaceId, [{ date: d1, minute: 720, dur: 60 }], "Card");
  const first = titled(d0);
  const second = titled(d1);
  await expectCard(page, d0, first, 600);
  await expectCard(page, d1, second, 720);
  await expect(page.locator('[data-sync="synced"]')).toBeAttached();
  const colW = await prepare(page);
  const a = await box(dayColumn(page, d0).locator(".card").filter({ hasText: first }));
  const b = await box(dayColumn(page, d1).locator(".card").filter({ hasText: second }));

  // From an empty slot above the first card to an empty one under the second, the Shift key held.
  await page.keyboard.down("Shift");
  await page.mouse.move(a.x + a.width / 2, a.y - 20);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2 + 8, a.y - 12, { steps: 2 });
  await page.mouse.move(b.x + b.width / 2, b.y + b.height + 20, { steps: 8 });
  await frame(page);
  await page.mouse.up();
  await page.keyboard.up("Shift");
  await expect.poll(() => selectedCount(page)).toBe(2);
  await expect(calendar(page).locator(".card.in-set")).toHaveCount(2);

  // A press on one member and a drag a day right moves both, in one step.
  const from = await box(dayColumn(page, d0).locator(".card").filter({ hasText: first }));
  const x = from.x + from.width / 2;
  const y = from.y + from.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 6, y, { steps: 2 });
  await page.mouse.move(x + colW, y, { steps: 8 });
  await frame(page);
  await page.mouse.up();
  await expectCard(page, d1, first, 600);
  await expectCard(page, d2, second, 720);

  await undo(page);
  await expectCard(page, d0, first, 600);
  await expectCard(page, d1, second, 720);
  await page.context().close();
});

test("Shift-click a range of sidebar rows and drag them into another list in row order", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createList(page, "Work");
  await createTasksIn(page, "Inbox", ["A", "B", "C", "D"]);
  await expect.poll(() => outline(page)).toEqual(["Inbox", "• A", "• B", "• C", "• D", "Work", "New list"]);

  // ⌘-click A (it becomes the anchor), Shift-click C: A, B and C.
  await modClick(page, titleButton(page, "A"));
  await titleButton(page, "C").click({ modifiers: ["Shift"] });
  await expect.poll(() => selectedCount(page)).toBe(3);
  await expect(taskRow(page, "B")).toHaveClass(/selected/);
  await expect(taskRow(page, "D")).not.toHaveClass(/selected/);

  // Grab C and drop the set on Work: the three arrive in their row order, D stays.
  const drag = await startDrag(page, taskRow(page, "C"));
  await drag.over(listRow(page, "Work"));
  await drag.drop();
  await expect.poll(() => outline(page)).toEqual(["Inbox", "• D", "Work", "• A", "• B", "• C", "New list"]);

  // One ⌘Z for the whole move.
  await undo(page);
  await expect.poll(() => outline(page)).toEqual(["Inbox", "• A", "• B", "• C", "• D", "Work", "New list"]);
  await page.context().close();
});

const listName = (page: Page, name: string) => listRow(page, name).getByRole("button", { name, exact: true });
/** The selected list rows (the sidebar's tint; the tasks' own selected rows carry `data-task-id`). */
const selectedLists = (page: Page) => sidebar(page).locator("[data-list-id].selected");
const listCount = (page: Page) => selectionBar(page).locator(".count");
const openBar = (page: Page) => selectionBar(page).and(page.locator(".open"));

// Lists (ADR 0039): the same ⌘-click and drag, on lists.
test("⌘-click three lists, drag them into a fourth: they land consecutively in tree order; ⌘Z puts them back", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  for (const name of ["A", "B", "C", "D"]) await createList(page, name);
  await expect.poll(() => outline(page)).toEqual(["Inbox", "A", "B", "C", "D", "New list"]);

  // Pick C, A, B in that order: the drop still lands them in the sidebar's row order.
  await modClick(page, listName(page, "C"));
  await expect(openBar(page)).toHaveCount(0); // one item: no bar yet
  await modClick(page, listName(page, "A"));
  await modClick(page, listName(page, "B"));
  await expect(selectedLists(page)).toHaveCount(3);
  await expect(listCount(page)).toHaveText("3 lists");
  await expect(listRow(page, "D")).not.toHaveClass(/selected/);

  const drag = await startDrag(page, listRow(page, "B"));
  await drag.over(listRow(page, "D"));
  await drag.drop();
  await expect.poll(() => outline(page)).toEqual(["Inbox", "D", "  A", "  B", "  C", "New list"]);
  await expect(selectedLists(page)).toHaveCount(3); // the set survives its drop

  // The release's click does not collapse a dropped list (a drag swallows it).
  await frame(page);
  await expect(listRow(page, "A").getByRole("button", { name: "Collapse A" })).toBeVisible();
  await expect(listRow(page, "D").getByRole("button", { name: "Collapse D" })).toBeVisible();

  // One ⌘Z for the whole move.
  await undo(page);
  await expect.poll(() => outline(page)).toEqual(["Inbox", "A", "B", "C", "D", "New list"]);
  await page.context().close();
});
