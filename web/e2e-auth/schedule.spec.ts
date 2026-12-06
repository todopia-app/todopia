import { expect, test, type Page } from "@playwright/test";
import { createTasksIn, openEditor, scheduleChip, schedulePanel, setSchedule, showScheduledTasks, sidebar, signedInPage, undo } from "./session";

// The schedule panel through the real app (spec M3a §6.5, §10.1): timed, all-day, range and clear
// from the editor's chip, one ⌘Z per panel session, a schedule that survives a reload and the month
// grid at phone width. (A backlog task cannot be opened from the UI yet: the app creates only todo
// tasks and the sidebar lists only those, so "backlog → todo" is covered by `model/schedule` and
// the panel's browser tests.)

const pad = (n: number) => String(n).padStart(2, "0");
const iso = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;

/** The 10th and 12th of next month: always inside the grid the panel shows once it is paged forward, and in the future. */
/** The month after `from`'s (default today's): the panel's "Next month" from the month it shows. */
function nextMonth(from = new Date()) {
  const t = from;
  const first = new Date(t.getFullYear(), t.getMonth() + 1, 1);
  const y = first.getFullYear();
  const m = first.getMonth() + 1;
  const monthName = first.toLocaleString("en", { month: "short" });
  const weekday = (d: number) => new Date(y, m - 1, d).toLocaleString("en", { weekday: "short" });
  return { tenth: iso(y, m, 10), twelfth: iso(y, m, 12), monthName, tenthChip: `${weekday(10)} 10 ${monthName}`, twelfthChip: `${weekday(12)} 12 ${monthName}` };
}

/** Shows a time as the app does on this browser's clock (the locale's: no preference is set in these tests). */
async function clockOf(page: Page): Promise<(hour: number, minute: number) => string> {
  const hour12 = await page.evaluate(() => /^h1[12]$/.test(new Intl.DateTimeFormat(undefined, { hour: "numeric" }).resolvedOptions().hourCycle ?? ""));
  return (hour, minute) => {
    const mm = pad(minute);
    return hour12 ? `${hour % 12 === 0 ? 12 : hour % 12}:${mm} ${hour < 12 ? "AM" : "PM"}` : `${pad(hour)}:${mm}`;
  };
}

const synced = (page: Page) => expect(page.locator('[data-sync="synced"]')).toBeAttached();

test("schedules a task from the editor: today, a day, times and a timed range", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Gift"]);
  const editor = await openEditor(page, "Gift");
  const chip = scheduleChip(editor);
  await expect(chip).toHaveAccessibleName("Schedule: No date");

  const d = nextMonth();
  const t = await clockOf(page);
  // Today, then a day of next month, All day off with typed times, then a range: each call is one panel session.
  await setSchedule(page, editor, { preset: "Today" });
  await expect(chip).toHaveAccessibleName("Schedule: Today");
  await setSchedule(page, editor, { day: d.tenth });
  await expect(chip).toHaveAccessibleName(`Schedule: ${d.tenthChip}`);

  await setSchedule(page, editor, { allDay: false, start: "10:00", end: "11:00" });
  await expect(chip).toHaveAccessibleName(`Schedule: ${d.tenthChip} · ${t(10, 0)}–${t(11, 0)}`);

  await setSchedule(page, editor, { day: d.tenth, through: d.twelfth });
  await expect(chip).toHaveAccessibleName(`Schedule: ${d.tenthChip} ${t(10, 0)} – ${d.twelfthChip} ${t(11, 0)}`);
  await expect(editor).toBeVisible();
  await synced(page);
  await page.context().close();
});

test("each panel session is one undo step", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Gift"]);
  const editor = await openEditor(page, "Gift");
  const chip = scheduleChip(editor);
  const d = nextMonth();

  // Two panel sessions (the panel closes between the calls): two undo steps.
  await setSchedule(page, editor, { preset: "Today" });
  await expect(chip).toHaveAccessibleName("Schedule: Today");
  await setSchedule(page, editor, { day: d.tenth });
  await expect(chip).toHaveAccessibleName(`Schedule: ${d.tenthChip}`);

  // ⌘Z undoes session 2 (the day), the next one session 1 (back to No date).
  await undo(page);
  await expect(chip).toHaveAccessibleName("Schedule: Today");
  await undo(page);
  await expect(chip).toHaveAccessibleName("Schedule: No date");
  await page.context().close();
});

test("a whole panel session (preset, day, range, All day, times) is undone by one ⌘Z", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Gift"]);
  const editor = await openEditor(page, "Gift");
  const chip = scheduleChip(editor);
  // "Tomorrow" shows tomorrow's month first (on the last day of a month, the next one), and "Next month" steps from it.
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  const d = nextMonth(tomorrow);
  const t = await clockOf(page);

  // Without closing the panel: its controls share one session.
  await scheduleChip(editor).click();
  const panel = schedulePanel(page);
  await panel.getByRole("button", { name: "Tomorrow", exact: true }).click();
  await panel.getByRole("button", { name: "Next month", exact: true }).click();
  await panel.locator(`[role=gridcell][data-date="${d.tenth}"]`).click();
  await panel.locator(`[role=gridcell][data-date="${d.twelfth}"]`).click({ modifiers: ["Shift"] });
  await panel.getByRole("switch", { name: "All day" }).click();
  await panel.getByRole("combobox", { name: "Ends" }).fill("11:30");
  await panel.getByRole("combobox", { name: "Ends" }).press("Enter");
  await expect(chip).toHaveAccessibleName(`Schedule: ${d.tenthChip} · ${t(9, 0)}–${t(11, 30)}`);
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);

  await undo(page);
  await expect(chip).toHaveAccessibleName("Schedule: No date");
  await page.context().close();
});

test("the schedule survives a reload, and Clear survives one too", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Gift"]);
  await showScheduledTasks(page); // the task is reopened from its sidebar row once it has a date
  let editor = await openEditor(page, "Gift");
  const d = nextMonth();
  const t = await clockOf(page);

  await setSchedule(page, editor, { day: d.tenth, allDay: false, start: "10:00", end: "11:00" });
  const label = `Schedule: ${d.tenthChip} · ${t(10, 0)}–${t(11, 0)}`;
  await expect(scheduleChip(editor)).toHaveAccessibleName(label);
  await synced(page);
  await page.reload();
  await expect(page.locator("[data-testid=shell]")).toBeVisible();
  editor = await openEditor(page, "Gift");
  await expect(scheduleChip(editor)).toHaveAccessibleName(label);

  await setSchedule(page, editor, { preset: "Clear" });
  await expect(scheduleChip(editor)).toHaveAccessibleName("Schedule: No date");
  await synced(page);
  await page.reload();
  await expect(page.locator("[data-testid=shell]")).toBeVisible();
  editor = await openEditor(page, "Gift");
  await expect(scheduleChip(editor)).toHaveAccessibleName("Schedule: No date");
  await page.context().close();
});

test("a time typed and left is applied when a press outside closes the panel; Esc closes the panel, then the editor", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Gift"]);
  await showScheduledTasks(page);
  let editor = await openEditor(page, "Gift");
  const d = nextMonth();
  const t = await clockOf(page);
  await setSchedule(page, editor, { day: d.tenth, allDay: false, start: "10:00", end: "11:00" });

  await scheduleChip(editor).click();
  const panel = schedulePanel(page);
  await panel.getByRole("combobox", { name: "Starts" }).fill("9:15");
  // A press outside closes the panel and the editor together; the typed time is applied, not lost.
  // A neutral spot: the sidebar's "Lists" heading (the month label opens its own dropdown, UX polish 4).
  await sidebar(page).getByRole("heading", { name: "Lists" }).click();
  await expect(panel).toHaveCount(0);
  await expect(editor).toHaveCount(0);
  editor = await openEditor(page, "Gift");
  await expect(scheduleChip(editor)).toHaveAccessibleName(`Schedule: ${d.tenthChip} · ${t(9, 15)}–${t(10, 15)}`);

  await scheduleChip(editor).click();
  await expect(panel).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await expect(editor).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(editor).toHaveCount(0);
  await page.context().close();
});

test("on a phone the panel fits the screen and its day discs stay in their columns", async ({ browser }) => {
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
  await createTasksIn(page, "Inbox", ["Gift"]);
  expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches)).toBe(true);

  // Below 768 px the editor is the full-screen sheet; the panel is a popover over it.
  await page.getByRole("button", { name: "Gift", exact: true }).first().tap();
  const editor = page.locator("[role=dialog][aria-modal=true]");
  await expect(editor.getByRole("textbox", { name: "Task title" })).toHaveValue("Gift");
  await scheduleChip(editor).tap();
  const panel = schedulePanel(page);
  await expect(panel).toBeVisible();

  const geometry = await panel.evaluate((el) => {
    const box = (e: Element) => e.getBoundingClientRect();
    const cells = [...el.querySelectorAll<HTMLElement>("[role=gridcell]")];
    const discs = cells.map((c) => ({ cell: box(c), disc: box(c.querySelector(".num")!) }));
    return {
      panel: { left: box(el).left, right: box(el).right },
      // A disc wider than its column, or one that is not round.
      overflow: discs.filter(({ cell, disc }) => disc.width > cell.width + 0.5 || disc.left < cell.left - 0.5 || disc.right > cell.right + 0.5).length,
      notRound: discs.filter(({ disc }) => Math.abs(disc.width - disc.height) > 0.5).length,
      cells: discs.length,
      scrollsX: document.documentElement.scrollWidth > document.documentElement.clientWidth,
      // The popover scrolls sideways when the grid is wider than it: columns that do not shrink to the panel.
      panelScrollsX: el.scrollWidth > el.clientWidth,
      // How far the seventh column reaches past the panel's padding (the discs' 44 px minimum widens the columns).
      pastPadding: box(cells[6]!).right - (box(el.firstElementChild!).right - parseFloat(getComputedStyle(el.firstElementChild!).paddingRight)),
      columns: new Set([...el.querySelectorAll("[role=gridcell]")].slice(0, 7).map((c) => Math.round(box(c).width))).size,
    };
  });
  expect(geometry.cells).toBeGreaterThanOrEqual(28);
  expect(geometry.panel.left).toBeGreaterThanOrEqual(0);
  expect(geometry.panel.right).toBeLessThanOrEqual(375);
  expect(geometry.overflow).toBe(0);
  expect(geometry.notRound).toBe(0);
  expect(geometry.columns).toBe(1);
  expect(geometry.pastPadding).toBeLessThanOrEqual(0.5);
  expect(geometry.scrollsX).toBe(false);
  expect(geometry.panelScrollsX).toBe(false);

  // A tap on a quick button schedules the task.
  await panel.getByRole("button", { name: "Tomorrow", exact: true }).tap();
  await expect(scheduleChip(editor)).toHaveAccessibleName("Schedule: Tomorrow");
  await context.close();
  await desktop.context().close();
});
