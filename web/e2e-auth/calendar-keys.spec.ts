import { expect, test, type Browser, type Page } from "@playwright/test";
import {
  addDays,
  blur,
  calendar,
  calendarControls,
  card,
  compactEditor,
  createAllDayTask,
  createTasksIn,
  createTimedTasks,
  dayColumn,
  focusCard,
  fullEditor,
  leftDate,
  modClick,
  modKey,
  pressKeys,
  ribbonState,
  selectedRow,
  signedInPage,
  todayIso,
} from "./session";

// The calendar by keyboard in the real app (M4c spec §7, §11.1): the ribbon is one Tab stop walked
// card by card with `j` / `k`, `shift+arrows` move the focused card (and the focus follows it to
// its new day), `g d` jumps to a date, `shift+c` opens a draft at the next quarter hour, a draft
// left by Tab resolves, and `Enter` / `Space` on a card open the compact / full editor once. Runs in
// Chromium and in WebKit (`auth-webkit`), where Tab does not reach buttons the way it does in
// Chromium (the Tab walk asserts the roving `tabindex` there instead) and a right click focuses
// nothing. Every test starts from its own `signedInPage` (a fresh user).

const WIDTH = 1440;
const HEIGHT = 900;

const palette = (page: Page) => page.locator('[data-overlay="palette"]');
const draft = (page: Page) => calendar(page).locator("[data-draft]");
const draftField = (page: Page) => calendar(page).getByRole("textbox", { name: /^New task/ });
const activeLabel = (page: Page) => page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? null);

/** The title `createTimedTasks` gives the `n`th task of `date`. */
const titled = (date: string, n = 1, prefix = "Card") => `${prefix} ${date} #${n}`;

/**
 * A signed-in page at 1440 × 900 in Week with, on the week's first day `d0`: a header bar and two
 * timed cards (9:00 and 14:00); on the next day `d1`: one card (10:00). Returns the days and the titles.
 */
async function week(browser: Browser) {
  const { page, workspaceId } = await signedInPage(browser);
  await page.setViewportSize({ width: WIDTH, height: HEIGHT });
  await blur(page);
  await expect.poll(() => leftDate(page)).toBeDefined();
  const d0 = (await leftDate(page))!;
  const d1 = addDays(d0, 1);
  await createAllDayTask(page, workspaceId, "Bar", d0);
  await createTimedTasks(page, workspaceId, [{ date: d0, minute: 540, dur: 60 }, { date: d0, minute: 840, dur: 60 }], "Card");
  await createTimedTasks(page, workspaceId, [{ date: d1, minute: 600, dur: 60 }], "Card");
  await expect(calendar(page).locator(".card")).toHaveCount(3);
  await expect(calendar(page).locator(".bar")).toHaveCount(1);
  await expect(page.locator('[data-sync="synced"]')).toBeAttached();
  return { page, d0, d1, early: titled(d0, 1), late: titled(d0, 2), next: titled(d1, 1) };
}

const startMin = (page: Page, title: string) => card(page, title).evaluate((el) => (el as HTMLElement).style.getPropertyValue("--start-min"));

test("the ribbon is one Tab stop: one card is tabbable, the checkboxes are not, and in Chromium a Tab from Today lands on it and the next leaves", async ({
  browser,
  browserName,
}) => {
  const { page } = await week(browser);
  const ribbonBox = calendar(page).locator(".ribbon-box");
  // Exactly one card or bar button is a tab stop: the first in reading order (the bar), the checkboxes none.
  await expect(calendar(page).locator("[data-task-open][tabindex='0']")).toHaveCount(1);
  await expect(calendar(page).locator("[data-task-open][tabindex='-1']")).toHaveCount(3);
  await expect(calendar(page).locator("input[type=checkbox]:not([tabindex='-1'])")).toHaveCount(0);
  await expect(calendar(page).locator(".bar [data-task-open]")).toHaveAttribute("tabindex", "0");

  test.skip(browserName === "webkit", "Tab skips buttons in WebKit unless the OS setting is on: the tabindex is asserted above");
  await calendarControls(page).getByRole("button", { name: "Today", exact: true }).focus();
  let reached = false;
  // The toolbar's controls and the top bar's (sync, Theme, gear, avatar) come first in the Tab order.
  for (let i = 0; i < 12 && !reached; i++) {
    await page.keyboard.press("Tab");
    reached = await ribbonBox.evaluate((el) => el.contains(document.activeElement));
  }
  expect(reached).toBe(true);
  expect(await page.evaluate(() => document.activeElement?.hasAttribute("data-task-open"))).toBe(true);
  expect(await page.evaluate(() => document.activeElement?.closest(".bar") !== null)).toBe(true);
  await page.keyboard.press("Tab");
  expect(await ribbonBox.evaluate((el) => el.contains(document.activeElement))).toBe(false); // left the ribbon in one Tab
  await page.context().close();
});

test("g c then j focuses the header bar of the first day before its cards, and j walks on to the next day; k walks back", async ({ browser }) => {
  const { page, early, late, next } = await week(browser);
  await pressKeys(page, ["g", "c"]);
  await expect(calendar(page).locator(".ribbon")).toBeFocused();

  await pressKeys(page, ["j"]);
  await expect.poll(() => activeLabel(page)).toMatch(/^Bar,/);
  await expect(calendar(page).locator(".bar.selected")).toHaveCount(1);
  await pressKeys(page, ["j"]);
  await expect.poll(() => activeLabel(page)).toMatch(new RegExp(`^${early},`));
  await expect(card(page, early)).toHaveClass(/selected/);
  await pressKeys(page, ["j"]);
  await expect.poll(() => activeLabel(page)).toMatch(new RegExp(`^${late},`));
  await pressKeys(page, ["j"]);
  await expect.poll(() => activeLabel(page)).toMatch(new RegExp(`^${next},`)); // the next day's first card
  await pressKeys(page, ["j"]);
  await expect.poll(() => activeLabel(page)).toMatch(new RegExp(`^${next},`)); // the end of the order: nothing further
  await pressKeys(page, ["k", "k", "k", "k"]);
  await expect.poll(() => activeLabel(page)).toMatch(/^Bar,/);
  await page.context().close();
});

test("shift+↓ four times moves the focused card an hour and one ⌘Z puts it back", async ({ browser }) => {
  const { page, early } = await week(browser);
  const mod = await modKey(page);
  await focusCard(page, early);
  expect(await startMin(page, early)).toBe("540");

  await pressKeys(page, ["Shift+ArrowDown", "Shift+ArrowDown", "Shift+ArrowDown", "Shift+ArrowDown"]);
  await expect.poll(() => startMin(page, early)).toBe("600");
  await expect.poll(() => activeLabel(page)).toMatch(new RegExp(`^${early},`)); // focus stayed on the card
  await page.keyboard.press(`${mod}+z`); // the four presses were one undo step
  await expect.poll(() => startMin(page, early)).toBe("540");
  await page.context().close();
});

test("shift+→ moves the card to the next day and it keeps the focus", async ({ browser }) => {
  const { page, d1, late } = await week(browser);
  await focusCard(page, late);
  await page.keyboard.press("Shift+ArrowRight");
  await expect(dayColumn(page, d1).locator(".card").filter({ hasText: late })).toBeVisible();
  await expect.poll(() => activeLabel(page)).toMatch(new RegExp(`^${late},`));
  await expect(card(page, late)).toHaveClass(/selected/);
  await page.context().close();
});

test("g d, a date 40 days ahead picked in the month grid by keyboard, Enter: the calendar shows it", async ({ browser }) => {
  const { page } = await week(browser);
  const today = await todayIso(page);
  const target = addDays(today, 40);
  await blur(page);
  await pressKeys(page, ["g", "d"]);
  const dialog = page.getByRole("dialog", { name: "Go to date" });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator(`[role=gridcell][data-date="${today}"]`)).toBeFocused();
  // 40 days = five weeks (↓) and five days (→); the grid pages to the next month on its own.
  await pressKeys(page, [...Array(5).fill("ArrowDown"), ...Array(5).fill("ArrowRight")]);
  await expect(dialog.locator(`[role=gridcell][data-date="${target}"]`)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(dialog).toHaveCount(0);
  await expect(calendar(page).locator(`.date-cell[data-date="${target}"]`)).toBeInViewport();
  await page.context().close();
});

test("shift+c opens a draft at the next quarter hour; typing and Enter create the task and focus its card, shift+↓ moves it", async ({ browser }) => {
  const { page } = await week(browser);
  const today = await todayIso(page);
  const nowMin = () => page.evaluate(() => new Date().getHours() * 60 + new Date().getMinutes());
  await blur(page);

  const before = await nowMin();
  await page.keyboard.press("Shift+C");
  await expect(draftField(page)).toBeFocused();
  const after = await nowMin();
  await page.keyboard.type("Keyboard draft");
  await page.keyboard.press("Enter");

  const created = card(page, "Keyboard draft");
  await expect(created).toHaveCount(1);
  await expect(dayColumn(page, today).locator(".card").filter({ hasText: "Keyboard draft" })).toHaveCount(1);
  await expect.poll(() => activeLabel(page)).toMatch(/^Keyboard draft,/); // the new card has the focus
  await expect(created).toHaveClass(/selected/);
  const nextQuarter = (m: number) => Math.min((Math.floor(m / 15) + 1) * 15, 24 * 60 - 60);
  const start = Number(await startMin(page, "Keyboard draft"));
  expect([nextQuarter(before), nextQuarter(after)]).toContain(start);
  expect(await created.evaluate((el) => (el as HTMLElement).style.getPropertyValue("--dur-min"))).toBe("60");

  await page.keyboard.press("Shift+ArrowUp"); // up a quarter: always room (the slot is at least 15 past 00:00 unless clamped at the day's end)
  await expect.poll(() => startMin(page, "Keyboard draft")).toBe(String(start - 15));
  await page.context().close();
});

test("a titled draft left by Tab is created; an empty one disappears", async ({ browser }) => {
  const { page } = await week(browser);
  await blur(page);

  await page.keyboard.press("Shift+C");
  await expect(draftField(page)).toBeFocused();
  await page.keyboard.type("Left by Tab");
  await page.keyboard.press("Tab");
  await expect(draft(page)).toHaveCount(0);
  await expect(card(page, "Left by Tab")).toHaveCount(1);

  const cards = await calendar(page).locator(".card").count();
  await page.keyboard.press("Escape");
  await blur(page);
  await page.keyboard.press("Shift+C");
  await expect(draftField(page)).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(draft(page)).toHaveCount(0);
  await expect(calendar(page).locator(".card")).toHaveCount(cards); // nothing was created
  await page.context().close();
});

test("⌘K from the draft's field keeps the draft: it is neither created nor discarded", async ({ browser }) => {
  const { page } = await week(browser);
  const mod = await modKey(page);
  await blur(page);
  await page.keyboard.press("Shift+C");
  await expect(draftField(page)).toBeFocused();
  await page.keyboard.type("Held draft");

  await page.keyboard.press(`${mod}+k`);
  await expect(palette(page)).toBeVisible();
  await expect(draft(page)).toHaveCount(1);
  await expect(card(page, "Held draft")).toHaveCount(0); // not created
  await page.keyboard.press("Escape");
  await expect(palette(page)).toHaveCount(0);
  await expect(draft(page)).toHaveCount(1); // not discarded
  await expect(draftField(page)).toHaveValue("Held draft");

  await page.keyboard.press("Escape"); // the draft's own Esc discards it
  await expect(draft(page)).toHaveCount(0);
  await expect(card(page, "Held draft")).toHaveCount(0);
  await page.context().close();
});

test("d, w and m still switch the views", async ({ browser }) => {
  const { page } = await week(browser);
  await blur(page);
  await page.keyboard.press("d");
  await expect.poll(async () => (await ribbonState(page)).days).toBe(1);
  await page.keyboard.press("m");
  await expect.poll(async () => (await ribbonState(page)).days).toBe(3);
  await page.keyboard.press("w");
  await expect.poll(async () => (await ribbonState(page)).days).toBe(7);
  await page.context().close();
});

test("Enter on a focused card opens the compact editor and Space the full one, once each, with no native click after", async ({ browser }) => {
  const { page, early } = await week(browser);
  const button = await focusCard(page, early);
  // A native click on the button would be a second `task.open`: count them.
  await page.evaluate(() => {
    const w = window as unknown as { __clicks: number };
    w.__clicks = 0;
    document.addEventListener("click", (e) => (e.target as Element | null)?.closest(".card .open") && w.__clicks++, true);
  });
  const clicks = () => page.evaluate(() => (window as unknown as { __clicks: number }).__clicks);

  await page.keyboard.press("Enter");
  await expect(compactEditor(page).getByRole("textbox", { name: "Task title" })).toHaveValue(early);
  await expect(fullEditor(page)).toHaveCount(0);
  expect(await clicks()).toBe(0);
  await page.keyboard.press("Escape");
  await expect(compactEditor(page)).toHaveCount(0);
  await expect(button).toBeFocused();

  await page.keyboard.press("Space");
  await expect(fullEditor(page).getByRole("textbox", { name: "Task title" })).toHaveValue(early);
  await expect(compactEditor(page)).toHaveCount(0);
  expect(await clicks()).toBe(0);
  await page.keyboard.press("Escape");
  await expect(fullEditor(page)).toHaveCount(0);
  await expect(button).toBeFocused();
  expect(await clicks()).toBe(0); // the keyup of Space (WebKit clicks on it) added none
  await page.context().close();
});

test("a right click on a calendar card selects it alone and opens its task menu, also where the press focuses nothing (Safari)", async ({ browser }) => {
  const { page, early } = await week(browser);
  await createTasksIn(page, "Inbox", ["Sidebar task"]);
  await blur(page);
  await page.getByRole("complementary", { name: "Lists" }).locator("[data-task-id]").filter({ hasText: "Sidebar task" }).click({ position: { x: 3, y: 8 } });
  await expect(selectedRow(page)).toContainText("Sidebar task");

  // The calendar's task menu (owner 2026-11-22): the menu, not the press, moves the selection to the card, so it
  // does in a browser whose right press focuses nothing (Safari): the press's default (the focus) is cancelled
  // here to stand in for it.
  await page.evaluate(() => addEventListener("mousedown", (e) => e.preventDefault(), true));
  await card(page, early).locator(".open").click({ button: "right" });
  const menu = page.getByRole("menu");
  await expect(menu.getByRole("menuitem", { name: /^Rename/ })).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: /^Won't do/ })).toBeVisible();
  await expect(card(page, early)).toHaveClass(/selected/);
  await expect(selectedRow(page)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await pressKeys(page, ["x"]); // the keys act on the card now
  await expect(card(page, early)).toHaveClass(/done/);
  await page.context().close();
});

test("the task menu of a calendar item: Shift+F10 on a header bar, its items act on that task, a set's menu on a member, and empty space keeps the browser's menu", async ({
  browser,
}) => {
  const { page, d0, early, late } = await week(browser);
  const menu = page.getByRole("menu");
  // Shift+F10 on a focused bar opens its menu under it; an item runs on the bar's task, and the focus comes back to the bar.
  const bar = await focusCard(page, "Bar");
  await page.keyboard.press("Shift+F10");
  await menu.getByRole("menuitem", { name: /^Won't do/ }).click();
  await expect(menu).toHaveCount(0);
  await expect(calendar(page).locator(".bar")).toHaveAttribute("data-wont-do", "");
  await expect(bar).toBeFocused();

  // A multi-set: a right click on a member keeps the set and shows the set forms.
  await modClick(page, card(page, early).locator(".open"));
  await modClick(page, card(page, late).locator(".open"));
  await card(page, late).locator(".open").click({ button: "right" });
  await expect(menu.getByRole("menuitem", { name: /^Complete 2 tasks/ })).toBeVisible();
  await expect(calendar(page).locator(".card.in-set")).toHaveCount(2);
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);

  // Empty space in a day: no app menu, the browser's is not prevented.
  const prevented = await dayColumn(page, d0).evaluate((el) => {
    const r = el.getBoundingClientRect();
    const ev = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: r.left + r.width / 2, clientY: r.bottom - 20 });
    return !el.dispatchEvent(ev);
  });
  expect(prevented).toBe(false);
  await expect(menu).toHaveCount(0);
  await page.context().close();
});

test("⌥↓ / ⌥↑ on a focused header bar move it inside its day's all-day row (header order, ADR 0021)", async ({ browser }) => {
  const { page, workspaceId } = await signedInPage(browser);
  await page.setViewportSize({ width: WIDTH, height: HEIGHT });
  await blur(page);
  await expect.poll(() => leftDate(page)).toBeDefined();
  const d1 = addDays((await leftDate(page))!, 1);
  await createAllDayTask(page, workspaceId, "First", d1);
  await createAllDayTask(page, workspaceId, "Second", d1);
  await expect(calendar(page).locator(".bar")).toHaveCount(2, { timeout: 10_000 });
  const top = (title: string) => calendar(page).locator(".bar").filter({ hasText: title }).evaluate((el) => el.getBoundingClientRect().top);
  await expect.poll(async () => (await top("First")) < (await top("Second"))).toBe(true);
  await focusCard(page, "First");
  await page.keyboard.press("Alt+ArrowDown");
  await expect.poll(async () => (await top("Second")) < (await top("First"))).toBe(true);
  await expect.poll(() => activeLabel(page)).toMatch(/^First,/);
  await page.keyboard.press("Alt+ArrowUp");
  await expect.poll(async () => (await top("First")) < (await top("Second"))).toBe(true);
  await page.context().close();
});
