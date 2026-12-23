import { expect, test, type Locator } from "@playwright/test";
import { calendar as calendarPane, compactEditor, createTasksIn, fullEditor, listRow, newTaskField, sidebar, sheetHandle, showCalendar, showLists, signedInPage, taskRow } from "./session";

// The responsive shell: under 768 px the calendar, its lists in a sheet beneath (ADR 0094, in place of M2b §5.7's switch); at
// desktop widths both are always there.

const hasHorizontalScroll = (page: import("@playwright/test").Page) =>
  page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);

test("a phone is the calendar with its lists in a sheet beneath: its strip, its half, the whole; the bar has one row", async ({ browser }) => {
  const { page: desktop } = await signedInPage(browser);
  const context = await browser.newContext({ baseURL: desktop.url(), isMobile: true, hasTouch: true, viewport: { width: 375, height: 812 } });
  await context.addCookies(await desktop.context().cookies());
  const page = await context.newPage();
  await page.goto("/app/");
  await expect(page.locator("[data-testid=shell]")).toBeVisible();
  const main = calendarPane(page);
  const handle = sheetHandle(page);
  const box = async (l: Locator) => (await l.boundingBox())!;

  // The strip: the calendar ends where it begins. No switch, and the calendar's controls are in the bar, clear of the rest.
  await expect(handle).toHaveAccessibleName(/^Show the lists/);
  await expect(page.getByRole("radiogroup", { name: "Pane" })).toHaveCount(0);
  const ends = async () => (await box(main)).y + (await box(main)).height;
  await expect.poll(async () => Math.abs((await ends()) - (await box(handle)).y)).toBeLessThanOrEqual(1);
  const account = await box(page.getByRole("button", { name: "Account menu" }));
  const view = await box(page.getByRole("button", { name: /^Calendar view/ }));
  expect(Math.abs(view.y + view.height / 2 - (account.y + account.height / 2))).toBeLessThanOrEqual(2);
  expect(account.x + account.width).toBeLessThanOrEqual(375);
  expect(await hasHorizontalScroll(page)).toBe(false);

  // A tap: the lists take the lower part, without the search and the goals; the calendar still ends above them.
  await handle.tap();
  await expect(handle).toHaveAccessibleName("Hide the lists");
  await expect(listRow(page, "Inbox")).toBeVisible();
  await expect(sidebar(page).getByRole("searchbox")).toBeHidden();
  await expect.poll(async () => Math.abs((await ends()) - (await box(handle)).y)).toBeLessThanOrEqual(1);
  await handle.tap();
  await expect(handle).toHaveAccessibleName(/^Show the lists/);

  // Today off screen: its number is the way back, in place of ‹ Today ›.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("ArrowRight");
  const back = page.getByRole("group", { name: "Calendar controls" }).getByRole("button", { name: "Go to today" });
  await back.tap();
  await expect(back).toHaveCount(0);

  // Pulled to the top: the whole lists, with the search; the calendar is out of sight.
  await showLists(page);
  await expect(sidebar(page).getByRole("searchbox")).toBeVisible();
  await expect(main).toBeHidden();
  expect((await box(sidebar(page))).width).toBeGreaterThanOrEqual(374);
  await showCalendar(page);
  await expect(main).toBeVisible();

  // `]` is the half's key, `c` (new task) brings the whole lists.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("]");
  await expect(handle).toHaveAccessibleName("Hide the lists");
  await page.keyboard.press("c");
  await expect(handle).toHaveAccessibleName("Show the calendar");
  await expect(newTaskField(page)).toBeFocused();
  await context.close();

  // At desktop width: no sheet, both visible.
  await expect(sheetHandle(desktop)).toHaveCount(0);
  await expect(sidebar(desktop)).toBeVisible();
  await expect(calendarPane(desktop)).toBeVisible();
  await desktop.context().close();
});

test("a switch to the calendar and back keeps the sidebar's scroll position", async ({ browser }) => {
  const { page: desktop } = await signedInPage(browser);
  const context = await browser.newContext({
    baseURL: desktop.url(),
    isMobile: true,
    hasTouch: true,
    viewport: { width: 375, height: 600 },
  });
  await context.addCookies(await desktop.context().cookies());
  const page = await context.newPage();
  await page.goto("/app/");
  await expect(page.locator("[data-testid=shell]")).toBeVisible();
  await expect(sidebar(page).getByRole("status")).toHaveCount(0);
  await showLists(page);

  await createTasksIn(page, "Inbox", Array.from({ length: 20 }, (_, i) => `Task ${i + 1}`));
  const scroller = sidebar(page).locator(".list");
  await scroller.evaluate((el) => (el.scrollTop = el.scrollHeight));
  await expect(sidebar(page).getByRole("checkbox", { name: "Complete Task 20" })).toBeVisible();
  const kept = await scroller.evaluate((el) => el.scrollTop);
  expect(kept).toBeGreaterThan(0);

  await showCalendar(page);
  await showLists(page);
  await expect(sidebar(page).getByRole("checkbox", { name: "Complete Task 20" })).toBeVisible();
  expect(await scroller.evaluate((el) => el.scrollTop)).toBe(kept);

  await context.close();
  await desktop.context().close();
});

test("on a phone a tap on a task opens the editor full screen, not as a popover", async ({ browser }) => {
  const { page: desktop } = await signedInPage(browser);
  const context = await browser.newContext({
    baseURL: desktop.url(),
    isMobile: true,
    hasTouch: true,
    viewport: { width: 375, height: 812 },
  });
  await context.addCookies(await desktop.context().cookies());
  const page = await context.newPage();
  await page.goto("/app/");
  await expect(page.locator("[data-testid=shell]")).toBeVisible();
  await expect(sidebar(page).getByRole("status")).toHaveCount(0);
  await showLists(page);
  await createTasksIn(page, "Inbox", ["Gift"]);

  await taskRow(page, "Gift").getByRole("button", { name: "Gift", exact: true }).tap();
  const editor = fullEditor(page);
  await expect(editor.getByRole("textbox", { name: "Task title" })).toHaveValue("Gift");
  await expect(compactEditor(page)).toHaveCount(0);
  // Full screen: the dialog fills the viewport, and there is no ⤢ to expand it further.
  const box = (await editor.boundingBox())!;
  expect(box.width).toBeGreaterThanOrEqual(374);
  expect(box.height).toBeGreaterThanOrEqual(811);
  await expect(editor.getByRole("button", { name: "Expand" })).toHaveCount(0);
  // Its properties (list, goal, tags, priority) stand at the screen's foot, however little the task holds.
  const list = (await editor.getByRole("button", { name: "List: Inbox" }).boundingBox())!;
  const priority = (await editor.getByRole("button", { name: "Priority: None" }).boundingBox())!;
  for (const b of [list, priority]) expect(812 - (b.y + b.height)).toBeLessThan(b.height);
  expect(await hasHorizontalScroll(page)).toBe(false);

  await editor.getByRole("button", { name: "Close" }).tap();
  await expect(fullEditor(page)).toHaveCount(0);
  await context.close();
  await desktop.context().close();
});

test("on a phone an empty calendar tells a finger what to do, and the first task says once that the plan is on the computer too", async ({ browser }) => {
  const { page } = await signedInPage(browser, { context: { isMobile: true, hasTouch: true, viewport: { width: 375, height: 812 } } });
  // A finger holds, and there is no C key.
  await expect(calendarPane(page).getByText("Hold a time to add a task")).toBeVisible();
  await expect(calendarPane(page).getByText("Drag across the calendar to plan a task")).toBeHidden();
  const notice = page.getByText(`Your plan is on your computer too: ${new URL(page.url()).host}`);
  await expect(notice).toHaveCount(0);
  await expect(page.locator('[data-sync="synced"]')).toBeAttached();
  await showLists(page);
  await createTasksIn(page, "Inbox", ["Gift"]);
  await expect(notice).toBeVisible();
  await expect(notice).toHaveCount(0, { timeout: 15_000 });
  await createTasksIn(page, "Inbox", ["Card"]);
  await expect(taskRow(page, "Card")).toBeVisible();
  await expect(notice).toHaveCount(0);
  await page.context().close();
});

test("on a computer the first task says nothing about computers", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await expect(page.locator('[data-sync="synced"]')).toBeAttached();
  await createTasksIn(page, "Inbox", ["Gift"]);
  await expect(taskRow(page, "Gift")).toBeVisible();
  await expect(page.getByText(/Your plan is on your computer too/)).toHaveCount(0);
  await page.context().close();
});
