import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  addDays,
  bar,
  blur,
  calendar,
  card,
  compactEditor,
  createTasksIn,
  dayColumn,
  frame,
  leftDate,
  listRow,
  modKey,
  openEditor,
  ribbon,
  signedInPage,
  sidebar,
  startDrag,
  taskRow,
  taskTree,
  undo,
  withAlt,
} from "./session";

// A sidebar task dragged onto the calendar (M3b spec §6, Task 8) against the real stack, in Chromium
// (`auth`) and WebKit (`auth-webkit`): the grid gives it a timed slot (the 15-minute floor under the
// pointer, the default hour), the header an all-day date, and the sidebar's own ghost gives way to the
// calendar's while the pointer is over it; one ⌘Z undoes a drop. (A backlog task is not in the sidebar yet,
// so its drop is covered in `GesturesDrop.browser.test.ts`.)

const box = async (l: Locator) => (await l.boundingBox())!;

/** The calendar's ghost (a dashed card or bar in the ribbon), not the sidebar's row copy. */
const calendarGhost = (page: Page) => ribbon(page).locator(".ghost");
/** The dragged row's copy that follows the pointer (`DragGhost`, on `document.body`). */
const rowGhost = (page: Page) => page.locator("[data-drag-ghost]");

/** The grid scrolled so 08:00 is at its top (1 px a minute). */
async function prepare(page: Page) {
  await ribbon(page).evaluate((el) => (el.scrollTop = 480));
  await frame(page);
}

/** The ISO `date`'s column at wall minute `minute` (the column's top is minute 0), in the viewport. */
async function slotAt(page: Page, date: string, minute: number) {
  const c = await box(dayColumn(page, date));
  return { x: c.x + c.width / 2, y: c.y + minute };
}

/** A card of `title` on `date` at `minute` for `dur` minutes. */
async function expectCard(page: Page, date: string, title: string, minute: number, dur: number) {
  const c = dayColumn(page, date).locator(".card").filter({ hasText: title });
  await expect(c).toHaveCount(1, { timeout: 10_000 });
  await expect.poll(() => c.evaluate((el) => (el as HTMLElement).style.getPropertyValue("--start-min")), { timeout: 10_000 }).toBe(String(minute));
  await expect.poll(() => c.evaluate((el) => (el as HTMLElement).style.getPropertyValue("--dur-min")), { timeout: 10_000 }).toBe(String(dur));
}

test("a sidebar task dropped on the grid is a one-hour card at the slot under the pointer; on the header an all-day bar; one ⌘Z each", { tag: "@smoke" }, async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Alpha", "Beta"]);
  await expect(taskRow(page, "Beta")).toBeVisible();
  const left = (await leftDate(page))!;
  await prepare(page);

  // The grid: 10:10 on the day after the left one floors to 10:00, an hour long.
  let drag = await startDrag(page, taskRow(page, "Alpha"));
  await expect(rowGhost(page)).toHaveCount(1); // over the sidebar: its own row copy
  await expect(calendarGhost(page)).toHaveCount(0);
  const at = await slotAt(page, addDays(left, 1), 610);
  await drag.at(at.x, at.y);
  await expect(calendarGhost(page)).toHaveCount(1); // over the calendar: the zone's
  await expect(calendarGhost(page)).toContainText("10:00");
  await expect(rowGhost(page)).toHaveCount(0);
  await drag.drop();
  await expectCard(page, addDays(left, 1), "Alpha", 600, 60);
  await expect(calendarGhost(page)).toHaveCount(0);
  await expect(taskRow(page, "Alpha")).toHaveCount(0); // scheduled: the sidebar lists only tasks without a time by default

  // Back over the sidebar: the zone lets go, the row copy returns and a drop there is the sidebar's.
  drag = await startDrag(page, taskRow(page, "Beta"));
  await drag.at(at.x, at.y);
  await expect(calendarGhost(page)).toHaveCount(1);
  const row = await box(taskRow(page, "Beta"));
  await drag.at(row.x + 60, row.y + row.height / 2);
  await expect(calendarGhost(page)).toHaveCount(0);
  await expect(rowGhost(page)).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(rowGhost(page)).toHaveCount(0);
  await drag.drop();

  // The header: Beta becomes all-day on the day two after the left one.
  drag = await startDrag(page, taskRow(page, "Beta"));
  const header = await box(calendar(page).locator("[data-header-box]"));
  const col = await box(dayColumn(page, addDays(left, 2)));
  await drag.at(col.x + col.width / 2, header.y + header.height / 2);
  await expect(calendarGhost(page).filter({ hasText: "Beta" })).toHaveCount(1); // the header overlay's bar; the body's draws nothing for it
  await drag.drop();
  await expect(bar(page, "Beta")).toHaveCount(1, { timeout: 10_000 });
  // Its place once the drop has settled (the bars glide to their places for a moment after a gesture): inside its day.
  await expect(async () => {
    const b = await box(bar(page, "Beta"));
    const day = await box(dayColumn(page, addDays(left, 2)));
    expect(b.x).toBeGreaterThanOrEqual(day.x - 1);
    expect(b.x + b.width).toBeLessThanOrEqual(day.x + day.width + 1);
  }).toPass({ timeout: 5_000 });

  // One ⌘Z per drop, newest first.
  await undo(page);
  await expect(bar(page, "Beta")).toHaveCount(0);
  await undo(page);
  await expect(card(page, "Alpha")).toHaveCount(0);
  await expect(taskRow(page, "Alpha")).toBeVisible();
});

test("a set dragged from the sidebar lands at one slot: both rows ⌘-clicked, dragged onto Thursday 09:00; one ⌘Z restores both (multi-selection §7)", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Alpha", "Beta"]);
  await expect(taskRow(page, "Beta")).toBeVisible();
  const left = (await leftDate(page))!;
  await prepare(page);
  const mod = await modKey(page);
  const title = (name: string) => taskRow(page, name).getByRole("button", { name, exact: true }).first();
  await blur(page);
  await title("Alpha").click({ modifiers: [mod] });
  await title("Beta").click({ modifiers: [mod] });

  const drag = await startDrag(page, taskRow(page, "Alpha"));
  // The way in from the sidebar crosses the grid's top and side edge zones, which may scroll the ribbon a
  // little (the drag's auto-scroll): aim again once over the grid, so the pointer is over 09:00 when it lets
  // go (D8: the set lands at the slot the pointer is over, as a lone drop does).
  let at = await slotAt(page, addDays(left, 3), 540);
  await drag.at(at.x, at.y);
  at = await slotAt(page, addDays(left, 3), 540);
  await drag.at(at.x, at.y);
  await expect(calendarGhost(page)).toHaveCount(1);
  await expect(calendarGhost(page)).toContainText("9:00");
  await expect(calendarGhost(page).locator("[data-ghost-count]")).toHaveText("2");
  await drag.drop();
  await expectCard(page, addDays(left, 3), "Alpha", 540, 60);
  await expectCard(page, addDays(left, 3), "Beta", 540, 60);
  await expect(taskRow(page, "Alpha")).toHaveCount(0);
  await expect(taskRow(page, "Beta")).toHaveCount(0);

  await undo(page); // one step for the whole set
  await expect(card(page, "Alpha")).toHaveCount(0);
  await expect(card(page, "Beta")).toHaveCount(0);
  await expect(taskRow(page, "Alpha")).toBeVisible();
  await expect(taskRow(page, "Beta")).toBeVisible();
});

test("Esc over the calendar drops nothing and the release after it opens nothing", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Alpha"]);
  await expect(taskRow(page, "Alpha")).toBeVisible();
  const left = (await leftDate(page))!;
  await prepare(page);
  const drag = await startDrag(page, taskRow(page, "Alpha"));
  const at = await slotAt(page, addDays(left, 1), 610);
  await drag.at(at.x, at.y);
  await expect(calendarGhost(page)).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(calendarGhost(page)).toHaveCount(0);
  await drag.drop();
  await frame(page);
  await expect(card(page, "Alpha")).toHaveCount(0);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("a subtask dragged out of the compact editor: onto the grid it is scheduled and stays a subtask, onto a list it becomes a task; the editor fades meanwhile; one ⌘Z each", async ({
  browser,
}) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Trip"]);
  const editor = await openEditor(page, "Trip");
  const subtasks = editor.getByRole("region", { name: /^Subtasks/ });
  const field = subtasks.getByRole("textbox", { name: "Add subtask" });
  await field.click();
  for (const title of ["Flights", "Pack"]) {
    await field.fill(title);
    await page.keyboard.press("Enter");
    await expect(field).toHaveValue("");
  }
  await expect.poll(() => taskTree(page)).toEqual(["• Trip ▾", "  • Flights", "  • Pack"]);
  const left = (await leftDate(page))!;
  await prepare(page);
  const popover = compactEditor(page);
  const subtask = (title: string) => subtasks.getByRole("button", { name: title, exact: true });

  /** Presses a subtask's title in the editor and moves past the drag threshold. */
  async function pressSubtask(title: string) {
    const b = await box(subtask(title));
    await page.mouse.move(b.x + 10, b.y + b.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + 13, b.y + b.height / 2 + 6, { steps: 2 });
    await frame(page);
  }

  // Onto the grid: 10:10 on the left day floors to 10:00, an hour long; the editor stays open.
  await pressSubtask("Flights");
  const at = await slotAt(page, left, 610);
  await page.mouse.move(at.x, at.y, { steps: 8 });
  await frame(page);
  await expect(calendarGhost(page)).toHaveCount(1);
  await expect(calendarGhost(page)).toContainText("10:00");
  await expect(popover).toHaveClass(/faded/);
  await page.mouse.up();
  await expectCard(page, left, "Flights", 600, 60);
  await expect(popover).not.toHaveClass(/faded/);
  await expect(subtask("Flights")).toBeVisible(); // still a subtask of Trip
  await expect(editor.getByRole("textbox", { name: "Task title" })).toHaveValue("Trip");

  // Onto the Inbox list's row in the sidebar: a top-level task at the end of the Inbox.
  await pressSubtask("Pack");
  const inbox = await box(listRow(page, "Inbox"));
  await page.mouse.move(inbox.x + 90, inbox.y + inbox.height / 2, { steps: 8 });
  await frame(page);
  await expect(sidebar(page).locator(".inside")).toHaveCount(1);
  await expect(popover).toHaveClass(/faded/);
  // Over the sidebar the row's copy follows the pointer, outside the faded popover (not see-through).
  await expect(rowGhost(page)).toContainText("Pack");
  expect(await rowGhost(page).evaluate((el) => el.parentElement === document.body)).toBe(true);
  await page.mouse.up();
  await expect.poll(() => taskTree(page)).toEqual(["• Trip", "• Pack"]); // Flights is scheduled: hidden by default
  await expect(subtask("Pack")).toHaveCount(0);
  await expect(subtasks).toHaveAccessibleName(/^Subtasks\s+0\/1$/);

  // One ⌘Z per drop, newest first.
  await undo(page);
  await expect.poll(() => taskTree(page)).toEqual(["• Trip ▾", "  • Pack"]);
  await undo(page);
  await expect(card(page, "Flights")).toHaveCount(0);
  await expect.poll(() => taskTree(page)).toEqual(["• Trip ▾", "  • Flights", "  • Pack"]);
});

test("a calendar card dragged onto a sidebar list loses its date and lands in that list; the calendar does not scroll meanwhile; one ⌘Z puts it back", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Alpha"]);
  const left = (await leftDate(page))!;
  await prepare(page);
  const drag = await startDrag(page, taskRow(page, "Alpha"));
  const at = await slotAt(page, addDays(left, 1), 610);
  await drag.at(at.x, at.y);
  await drag.drop();
  await expectCard(page, addDays(left, 1), "Alpha", 600, 60);
  await expect(taskRow(page, "Alpha")).toHaveCount(0);

  // The card's body, over the right edge of the calendar, onto the Inbox list's row.
  const c = await box(card(page, "Alpha"));
  await page.mouse.move(c.x + c.width / 2, c.y + c.height / 2);
  await page.mouse.down();
  await page.mouse.move(c.x + c.width / 2 + 10, c.y + c.height / 2, { steps: 2 });
  await frame(page);
  await expect(calendarGhost(page)).toHaveCount(1);
  const inbox = await box(listRow(page, "Inbox"));
  await page.mouse.move(inbox.x + 90, inbox.y + inbox.height / 2, { steps: 8 });
  // A step of the way may cross the ribbon's right edge zone and scroll it a few px (where the steps
  // land depends on the columns' width); over the sidebar it must not scroll at all.
  const arrived = await ribbon(page).evaluate((el) => el.scrollLeft);
  for (let i = 0; i < 10; i++) await frame(page);
  await expect(sidebar(page).locator(".inside")).toHaveCount(1);
  await expect(calendarGhost(page)).toHaveCount(0);
  await expect(rowGhost(page)).toContainText("Alpha");
  expect(await ribbon(page).evaluate((el) => el.scrollLeft)).toBe(arrived); // no edge scroll while over the sidebar
  await page.mouse.up();
  await expect(card(page, "Alpha")).toHaveCount(0, { timeout: 10_000 });
  await expect(taskRow(page, "Alpha")).toBeVisible();
  await expect(rowGhost(page)).toHaveCount(0);

  await undo(page);
  await expectCard(page, addDays(left, 1), "Alpha", 600, 60);
  await expect(taskRow(page, "Alpha")).toHaveCount(0);
});

// Duplicate tasks spec §6.4: ⌥ held across the two surfaces copies instead of moving (the pointer events carry `altKey`).
test("⌥-drag of a sidebar row onto Thursday 09:00 copies it; ⌘Z removes the copy", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Alpha"]);
  await expect(taskRow(page, "Alpha")).toBeVisible();
  const left = (await leftDate(page))!;
  await prepare(page);

  await withAlt(page, async () => {
    const drag = await startDrag(page, taskRow(page, "Alpha"));
    // As for the set above: aim again once over the grid (the way in may scroll the ribbon a little).
    let at = await slotAt(page, addDays(left, 3), 540);
    await drag.at(at.x, at.y);
    at = await slotAt(page, addDays(left, 3), 540);
    await drag.at(at.x, at.y);
    await expect(calendarGhost(page)).toContainText("9:00");
    await expect(page.locator(".ribbon-box")).toHaveClass(/\bcopying\b/); // the copy pointer
    await drag.drop();
  });
  await expectCard(page, addDays(left, 3), "Alpha", 540, 60);
  await expect(taskRow(page, "Alpha")).toHaveCount(1); // the original stays in the list, undated

  await undo(page);
  await expect(card(page, "Alpha")).toHaveCount(0, { timeout: 10_000 });
  await expect(taskRow(page, "Alpha")).toHaveCount(1);
});

test("⌥-drag of a card onto the sidebar list leaves the card and adds an undated row", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Alpha"]);
  const left = (await leftDate(page))!;
  await prepare(page);
  const drag = await startDrag(page, taskRow(page, "Alpha"));
  const at = await slotAt(page, addDays(left, 1), 610);
  await drag.at(at.x, at.y);
  await drag.drop();
  await expectCard(page, addDays(left, 1), "Alpha", 600, 60);
  await expect(taskRow(page, "Alpha")).toHaveCount(0);

  const c = await box(card(page, "Alpha"));
  await withAlt(page, async () => {
    await page.mouse.move(c.x + c.width / 2, c.y + c.height / 2);
    await page.mouse.down();
    await page.mouse.move(c.x + c.width / 2 + 10, c.y + c.height / 2, { steps: 2 });
    await frame(page);
    await expect(page.locator(".ribbon-box")).toHaveClass(/\bcopying\b/); // the copy pointer
    const inbox = await box(listRow(page, "Inbox"));
    await page.mouse.move(inbox.x + 90, inbox.y + inbox.height / 2, { steps: 8 });
    for (let i = 0; i < 10; i++) await frame(page);
    await expect(sidebar(page).locator(".inside")).toHaveCount(1);
    await expect(rowGhost(page)).toContainText("Alpha");
    await expect(page.locator(".ribbon-box")).toHaveClass(/\bcopying\b/); // a copy, as the drop will be
    await expect(card(page, "Alpha")).not.toHaveClass(/\bsource\b/); // the original is not dimmed
    await page.mouse.up();
  });
  await expect(taskRow(page, "Alpha")).toHaveCount(1, { timeout: 10_000 }); // the copy, without a date
  await expectCard(page, addDays(left, 1), "Alpha", 600, 60); // the original keeps its date
  await expect(rowGhost(page)).toHaveCount(0);

  await undo(page);
  await expect(taskRow(page, "Alpha")).toHaveCount(0, { timeout: 10_000 });
  await expectCard(page, addDays(left, 1), "Alpha", 600, 60);
});
