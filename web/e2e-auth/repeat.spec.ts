import { expect, test, type Locator, type Page } from "@playwright/test";
import { formatTimeRange } from "../src/lib/core/time";
import {
  addDays,
  answerAsk,
  backlogPanel,
  blur,
  calendar,
  calendarControls,
  calendarCards,
  cardOn,
  compactEditor,
  createSeries,
  createTasksIn,
  dayColumn,
  fullEditor,
  isoWeekday,
  leftDate,
  modKey,
  notice,
  openBacklog,
  openDatePanel,
  openEditor,
  pressKeys,
  ribbonState,
  setRepeatPreset,
  setSchedule,
  showScheduledTasks,
  sidebar,
  signedInPage,
  todayIso,
  undo,
} from "./session";

// Repeating tasks through the real app (spec M5b §11.1): the repeat section of the date panel, the series' cards
// on the calendar (the current one and faded upcoming ones), completing / skipping / detaching / deleting an
// occurrence, the ⌘K presets, the backlog, completion mode, a series across a DST change, a second device and a
// reload. A series made for the calendar is written through the server (`createSeries`, the user's other device);
// its days are relative to the week on screen so no test depends on today's weekday. Every test starts from its
// own `signedInPage` (a fresh user).

/**
 * Shows a card's time range (minutes of the day) as the app does on this browser's clock (the locale's: no preference
 * is set in these tests), through the app's own formatter, so the test follows its format (a repeated AM / PM dropped).
 */
async function rangeOf(page: Page): Promise<(startMin: number, endMin: number) => string> {
  const hour12 = await page.evaluate(() => /^h1[12]$/.test(new Intl.DateTimeFormat(undefined, { hour: "numeric" }).resolvedOptions().hourCycle ?? ""));
  return (startMin, endMin) => {
    const r = formatTimeRange(startMin, endMin, hour12);
    return `${r.start}–${r.end}`;
  };
}

/**
 * A signed-in page on the calendar with a daily timed series `title` at 10:00 whose first occurrence is the first
 * day of NEXT week, with that week on screen: the series shows from today on (a past occurrence is not drawn), so a
 * whole week of the current card and six upcoming ones needs a start in the future. `day(n)` is the n-th day of it.
 */
async function dailySeries(browser: Parameters<typeof signedInPage>[0], title = "Standup") {
  const signed = await signedInPage(browser);
  const { page, workspaceId } = signed;
  await page.setViewportSize({ width: 1440, height: 900 });
  await showScheduledTasks(page); // a series has a schedule: the sidebar lists it only while "hide scheduled" is off
  await blur(page);
  await expect.poll(() => leftDate(page)).toBeDefined();
  const week = addDays((await leftDate(page))!, 7);
  const id = await createSeries(page, workspaceId, title, { from: week, rrule: "FREQ=DAILY", timed: { minute: 10 * 60, dur: 60 } });
  await expect(cardOn(page, week, title)).toHaveCount(1);
  await calendarControls(page).getByRole("button", { name: "Next period" }).click();
  await expect.poll(() => leftDate(page)).toBe(week);
  await expect(cardOn(page, addDays(week, 6), title)).toHaveCount(1);
  return { ...signed, week, id, day: (n: number) => addDays(week, n) };
}

const opener = (page: Page, date: string, title: string) => cardOn(page, date, title).getByRole("button", { name: new RegExp(`^${title},`) });

/** Focuses the open button of the card (which selects it) so the keys act on it. */
async function selectCard(page: Page, date: string, title: string): Promise<Locator> {
  const button = opener(page, date, title);
  await button.focus();
  await expect(button).toBeFocused();
  return button;
}

/** How many cards of `title` the calendar renders, and how many of them are upcoming (virtual) occurrences. */
const counts = (page: Page, title: string) =>
  calendar(page).locator(".card").filter({ hasText: title }).evaluateAll((cards) => ({ all: cards.length, virtual: cards.filter((c) => c.classList.contains("virtual")).length }));

test("Weekly from the date panel shows the series in the week, once in the sidebar, with the repeat icon", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await page.setViewportSize({ width: 1440, height: 900 });
  await showScheduledTasks(page); // the sidebar row is asserted after the task has a date
  await createTasksIn(page, "Inbox", ["Standup"]);
  const editor = await openEditor(page, "Standup");
  await setSchedule(page, editor, { preset: "Today" });
  await setSchedule(page, editor, { allDay: false, start: "10:00", end: "11:00" });
  await openDatePanel(page);
  await setRepeatPreset(page, "Weekly on");
  await page.keyboard.press("Escape");
  await expect(editor.getByRole("button", { name: /^Schedule: / })).toHaveAccessibleName(/, repeats weekly$/);
  await page.keyboard.press("Escape");
  await expect(editor).toHaveCount(0);

  // The current card and the faded upcoming ones (next week is rendered beside the week on screen), each with the icon.
  const cards = calendarCards(page, "Standup");
  await expect(cards.first()).toBeVisible();
  await expect.poll(async () => (await counts(page, "Standup")).virtual).toBeGreaterThanOrEqual(1);
  const now = await counts(page, "Standup");
  expect(now.all - now.virtual).toBe(1);
  for (const c of await cards.all()) await expect(c.locator(".repeat svg")).toHaveCount(1);
  await expect(calendar(page).getByRole("button", { name: /^Standup, .*, repeats$/ })).toHaveCount(1);
  await expect(calendar(page).getByRole("button", { name: /^Standup, .*, upcoming occurrence$/ }).first()).toBeVisible();

  // The sidebar shows the series once, with its icon.
  const row = sidebar(page).getByRole("button", { name: "Standup, repeats", exact: true });
  await expect(row).toHaveCount(1);
  await expect(row.locator("xpath=ancestor::*[@data-task-id][1]").locator(".repeat svg")).toBeVisible();
  await page.context().close();
});

test("checking the current card leaves a done copy on its day and moves the series; ⌘Z restores both", async ({ browser }) => {
  const { page, day } = await dailySeries(browser);
  await cardOn(page, day(0), "Standup").getByRole("checkbox").click();
  await expect(notice(page, `Completed · next ${await nextChip(page, day(1))}`)).toBeVisible();
  // A done copy on the first day, the series now on the second (its current card, no longer faded).
  await expect(cardOn(page, day(0), "Standup")).toHaveCount(1);
  await expect(cardOn(page, day(0), "Standup")).toHaveClass(/done/);
  await expect(cardOn(page, day(1), "Standup")).not.toHaveClass(/virtual/);
  await expect(cardOn(page, day(1), "Standup").getByRole("button", { name: /, repeats$/ })).toHaveCount(1);

  await undo(page);
  await expect(cardOn(page, day(0), "Standup")).not.toHaveClass(/done/);
  await expect(cardOn(page, day(0), "Standup").getByRole("button", { name: /, repeats$/ })).toHaveCount(1);
  await expect(cardOn(page, day(1), "Standup")).toHaveClass(/virtual/);
  await expect.poll(async () => (await counts(page, "Standup")).all - (await counts(page, "Standup")).virtual).toBe(1);
  await page.context().close();
});

/** Pages the calendar forward until `week` (an ISO day) is its first day. */
async function showWeek(page: Page, week: string): Promise<void> {
  await expect.poll(() => leftDate(page)).toBeDefined();
  for (let i = 0; i < 6; i++) {
    const left = (await leftDate(page))!;
    if (left === week) break;
    await calendarControls(page).getByRole("button", { name: "Next period" }).click();
    await expect.poll(() => leftDate(page)).toBe(addDays(left, 7));
  }
  expect(await leftDate(page)).toBe(week);
}

/** The chip the notice shows for an ISO date ("Tue 17 Nov"), as the app writes it. */
async function nextChip(page: Page, iso: string): Promise<string> {
  return page.evaluate((iso) => {
    const [y, m, d] = iso.split("-").map(Number) as [number, number, number];
    const date = new Date(y, m - 1, d);
    const part = (o: Intl.DateTimeFormatOptions) => date.toLocaleString("en", o);
    return `${part({ weekday: "short" })} ${d} ${part({ month: "short" })}`;
  }, iso);
}

test("checking a future card leaves a done copy there and the series keeps its place", async ({ browser }) => {
  const { page, day } = await dailySeries(browser);
  await cardOn(page, day(3), "Standup").getByRole("checkbox").click();
  await expect(notice(page, `Completed · next ${await nextChip(page, day(4))}`)).toBeVisible();
  await expect(cardOn(page, day(3), "Standup")).toHaveCount(1);
  await expect(cardOn(page, day(3), "Standup")).toHaveClass(/done/);
  await expect(cardOn(page, day(0), "Standup").getByRole("button", { name: /, repeats$/ })).toHaveCount(1); // still the current one
  await expect(cardOn(page, day(2), "Standup")).toHaveClass(/virtual/);
  await expect(cardOn(page, day(4), "Standup")).toHaveClass(/virtual/);
  await undo(page);
  await expect(cardOn(page, day(3), "Standup")).toHaveClass(/virtual/);
  await page.context().close();
});

test("the editor opened from a future card says which occurrence it is, and its checkbox completes that one", async ({ browser }) => {
  const { page, day } = await dailySeries(browser);
  await opener(page, day(2), "Standup").click();
  const editor = compactEditor(page);
  await expect(editor.getByRole("textbox", { name: "Task title" })).toHaveValue("Standup");
  await expect(editor.getByText(/^Occurrence on /)).toBeVisible();
  await editor.getByRole("checkbox").click();
  await expect(cardOn(page, day(2), "Standup")).toHaveClass(/done/);
  await expect(cardOn(page, day(0), "Standup").getByRole("button", { name: /, repeats$/ })).toHaveCount(1);
  await page.context().close();
});

test("Skip this occurrence from the editor's ⋯ takes that day out of the series", async ({ browser }) => {
  const { page, day } = await dailySeries(browser);
  await opener(page, day(2), "Standup").click();
  const editor = compactEditor(page);
  await expect(editor.getByText(/^Occurrence on /)).toBeVisible();
  await editor.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Skip this occurrence" }).click();
  await expect(notice(page, `Skipped · next ${await nextChip(page, day(3))}`)).toBeVisible();
  await expect(cardOn(page, day(2), "Standup")).toHaveCount(0);
  await expect(cardOn(page, day(1), "Standup")).toHaveClass(/virtual/);
  await expect(cardOn(page, day(3), "Standup")).toHaveClass(/virtual/);
  await undo(page);
  await expect(cardOn(page, day(2), "Standup")).toHaveClass(/virtual/);
  await page.context().close();
});

test("dragging a future card moves only it: a copy lands on the new day, the series keeps its rule", async ({ browser }) => {
  const { page, day } = await dailySeries(browser);
  await cardOn(page, day(2), "Standup").evaluate((el) => el.scrollIntoView({ block: "center" }));
  await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => r())));
  const from = (await cardOn(page, day(2), "Standup").boundingBox())!;
  const x = from.x + from.width / 2;
  const y = from.y + from.height / 2;
  const to = (await dayColumn(page, day(4)).boundingBox())!;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 8, y, { steps: 2 });
  await page.mouse.move(to.x + to.width / 2, y, { steps: 10 });
  await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
  await page.mouse.up();

  await expect(cardOn(page, day(2), "Standup")).toHaveCount(0);
  const cards = cardOn(page, day(4), "Standup");
  await expect(cards).toHaveCount(2); // the series' upcoming one and the moved copy
  const copy = dayColumn(page, day(4)).locator(".card:not(.virtual)").filter({ hasText: "Standup" });
  await expect(copy).toHaveCount(1);
  await expect(copy.getByRole("button", { name: /, repeats$/ })).toHaveCount(0);
  await expect(cardOn(page, day(3), "Standup")).toHaveClass(/virtual/);
  await expect(cardOn(page, day(0), "Standup").getByRole("button", { name: /, repeats$/ })).toHaveCount(1);
  await page.context().close();
});

test("shift+→ twice on a future card leaves one detached task two days later and the series untouched; ⌘Z twice restores", async ({ browser }) => {
  const { page, day } = await dailySeries(browser);
  await selectCard(page, day(2), "Standup");
  await pressKeys(page, ["Shift+ArrowRight"]);
  await expect(cardOn(page, day(2), "Standup")).toHaveCount(0);
  await expect(dayColumn(page, day(3)).locator(".card:not(.virtual)").filter({ hasText: "Standup" })).toHaveCount(1);
  // The focus and the selection followed the copy: a second press moves it again.
  await expect(dayColumn(page, day(3)).locator(".card:not(.virtual) button.open").filter({ hasText: "Standup" })).toBeFocused();
  await pressKeys(page, ["Shift+ArrowRight"]);
  const copy = dayColumn(page, day(4)).locator(".card:not(.virtual)").filter({ hasText: "Standup" });
  await expect(copy).toHaveCount(1);
  await expect(dayColumn(page, day(3)).locator(".card:not(.virtual)").filter({ hasText: "Standup" })).toHaveCount(0);
  await expect(copy.getByRole("button", { name: /, repeats$/ })).toHaveCount(0);
  // The series: its other days are still there, day 2 excluded.
  await expect(cardOn(page, day(3), "Standup")).toHaveClass(/virtual/);
  await expect(cardOn(page, day(1), "Standup")).toHaveClass(/virtual/);
  await expect(cardOn(page, day(0), "Standup").getByRole("button", { name: /, repeats$/ })).toHaveCount(1);

  await undo(page); // the second move
  await expect(dayColumn(page, day(3)).locator(".card:not(.virtual)").filter({ hasText: "Standup" })).toHaveCount(1);
  await undo(page); // the detach
  await expect(cardOn(page, day(2), "Standup")).toHaveClass(/virtual/);
  await expect(dayColumn(page, day(3)).locator(".card:not(.virtual)").filter({ hasText: "Standup" })).toHaveCount(0);
  await expect(dayColumn(page, day(4)).locator(".card:not(.virtual)").filter({ hasText: "Standup" })).toHaveCount(0);
  await page.context().close();
});

test("⌫ on a future card asks; Esc deletes nothing", async ({ browser }) => {
  const { page, day } = await dailySeries(browser);
  const before = await counts(page, "Standup");
  await selectCard(page, day(3), "Standup");
  await pressKeys(page, ["Backspace"]);
  const dialog = page.getByRole("dialog", { name: "Delete “Standup”?" });
  await expect(dialog).toBeVisible();
  for (const name of ["Only this recurrence", "All future recurrences", "All unfinished recurrences", "Cancel"]) {
    await expect(dialog.getByRole("button", { name, exact: true })).toBeVisible();
  }
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  expect(await counts(page, "Standup")).toEqual(before);
  await expect(notice(page, "Task deleted")).toHaveCount(0);
  await page.context().close();
});

test("⌫ on a future card: All future recurrences ends the series there, ⌘Z brings it back", async ({ browser }) => {
  const { page, day } = await dailySeries(browser);
  await selectCard(page, day(3), "Standup");
  await pressKeys(page, ["Backspace"]);
  await answerAsk(page, "All future recurrences");
  await expect(notice(page, `Repeat ends before ${await nextChip(page, day(3))}`)).toBeVisible();
  await expect(cardOn(page, day(2), "Standup")).toHaveClass(/virtual/);
  for (const n of [3, 4, 5, 6]) await expect(cardOn(page, day(n), "Standup")).toHaveCount(0);
  await expect(cardOn(page, day(0), "Standup").getByRole("button", { name: /, repeats$/ })).toHaveCount(1);
  await undo(page);
  for (const n of [3, 4, 5, 6]) await expect(cardOn(page, day(n), "Standup")).toHaveClass(/virtual/);
  await page.context().close();
});

test("⌫ on a future card: Only this recurrence removes that day, All unfinished recurrences removes the task", async ({ browser }) => {
  const { page, day } = await dailySeries(browser);
  await selectCard(page, day(3), "Standup");
  await pressKeys(page, ["Backspace"]);
  await answerAsk(page, "Only this recurrence");
  await expect(notice(page, "Occurrence deleted")).toBeVisible();
  await expect(cardOn(page, day(3), "Standup")).toHaveCount(0);
  await expect(cardOn(page, day(2), "Standup")).toHaveClass(/virtual/);
  await expect(cardOn(page, day(4), "Standup")).toHaveClass(/virtual/);
  await expect(cardOn(page, day(0), "Standup").getByRole("button", { name: /, repeats$/ })).toHaveCount(1);
  await undo(page);
  await expect(cardOn(page, day(3), "Standup")).toHaveClass(/virtual/);

  await selectCard(page, day(5), "Standup");
  await pressKeys(page, ["Backspace"]);
  await answerAsk(page, "All unfinished recurrences");
  await expect(notice(page, "Task deleted")).toBeVisible();
  await expect(calendar(page).locator(".card").filter({ hasText: "Standup" })).toHaveCount(0);
  await expect(sidebar(page).getByRole("button", { name: /^Standup/ })).toHaveCount(0);
  await undo(page);
  await expect(cardOn(page, day(0), "Standup").getByRole("button", { name: /, repeats$/ })).toHaveCount(1);
  await expect(cardOn(page, day(5), "Standup")).toHaveClass(/virtual/);
  await page.context().close();
});

test("completing a series from the sidebar flashes its box (it stays unchecked), then the series is on its next date", async ({ browser }) => {
  const { page, day } = await dailySeries(browser);
  const row = sidebar(page).getByRole("button", { name: "Standup, repeats", exact: true }).locator("xpath=ancestor::*[@data-task-id][1]");
  const box = row.locator("label.box");
  await row.getByRole("checkbox").click();
  await expect(box).toHaveClass(/completing/);
  await expect(row.getByRole("checkbox")).not.toBeChecked();
  await expect(notice(page, `Completed · next ${await nextChip(page, day(1))}`)).toBeVisible();
  await expect(box).not.toHaveClass(/completing/);
  await expect(row.getByRole("checkbox")).not.toBeChecked();
  await page.context().close();
});

test("a completed occurrence is in the list's Completed section", async ({ browser }) => {
  const { page, day } = await dailySeries(browser);
  await cardOn(page, day(1), "Standup").getByRole("checkbox").click();
  await cardOn(page, day(0), "Standup").getByRole("checkbox").click();
  await expect(cardOn(page, day(0), "Standup")).toHaveClass(/done/);
  await sidebar(page).getByRole("button", { name: /^Completed \(/ }).click();
  await expect(sidebar(page).getByRole("button", { name: /^Completed \(2\)/ })).toBeVisible();
  await expect(sidebar(page).getByRole("button", { name: "Standup", exact: true })).toHaveCount(2); // the two copies
  await expect(sidebar(page).getByRole("button", { name: "Standup, repeats", exact: true })).toHaveCount(1); // the series
  await page.context().close();
});

test("Custom: every 2 weeks on Monday and Thursday, ending after 4 times, shows exactly 3 upcoming occurrences", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await page.setViewportSize({ width: 1440, height: 900 });
  await createTasksIn(page, "Inbox", ["Sprint"]);
  const editor = await openEditor(page, "Sprint");
  await setSchedule(page, editor, { preset: "Today" });
  await setSchedule(page, editor, { allDay: false, start: "10:00", end: "11:00" });
  const panel = await openDatePanel(page);
  await setRepeatPreset(page, "Custom…");
  const section = panel.getByRole("region", { name: "Repeat" });
  await section.getByRole("spinbutton", { name: "Repeat every" }).fill("2");
  await section.getByRole("radio", { name: "Week", exact: true }).click();
  const days = section.getByRole("group", { name: "Weekdays" });
  for (const [name, want] of [["Monday", true], ["Thursday", true]] as const) {
    if ((await days.getByRole("button", { name }).getAttribute("aria-pressed")) !== String(want)) await days.getByRole("button", { name }).click();
  }
  for (const name of ["Tuesday", "Wednesday", "Friday", "Saturday", "Sunday"]) {
    if ((await days.getByRole("button", { name }).getAttribute("aria-pressed")) === "true") await days.getByRole("button", { name }).click();
  }
  await expect(days.getByRole("button", { name: "Monday" })).toHaveAttribute("aria-pressed", "true");
  await expect(days.getByRole("button", { name: "Thursday" })).toHaveAttribute("aria-pressed", "true");
  await section.getByRole("radio", { name: "After", exact: true }).click();
  await section.getByRole("spinbutton", { name: "Occurrences" }).fill("4");
  await expect(section.getByRole("status")).toContainText("Next:");
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(editor).toHaveCount(0);

  // Walk the calendar forward a week at a time and gather every Sprint occurrence the ribbon renders.
  await blur(page);
  await pressKeys(page, ["g", "c"]);
  await expect(calendar(page).locator(".ribbon")).toBeFocused();
  const seen = new Map<string, boolean>();
  const gather = async () => {
    const found = await calendar(page)
      .locator(".card")
      .filter({ hasText: "Sprint" })
      .evaluateAll((cards) =>
        cards.map((c) => ({ date: c.closest<HTMLElement>(".day")?.dataset.date ?? "", virtual: c.classList.contains("virtual") })),
      );
    for (const f of found) seen.set(f.date, f.virtual);
  };
  await gather();
  for (let i = 0; i < 4; i++) {
    const before = await leftDate(page);
    await page.keyboard.press("ArrowRight");
    await expect.poll(async () => (await ribbonState(page)).left, { timeout: 10_000 }).not.toBe(before);
    await expect.poll(async () => (await ribbonState(page)).left, { timeout: 10_000 }).toBeDefined();
    await gather();
  }
  const dates = [...seen.keys()].sort();
  expect(dates, "the series' four occurrences").toHaveLength(4);
  expect([...seen.values()].filter((v) => v)).toHaveLength(3);
  expect(seen.get(dates[0]!)).toBe(false); // the first is the current one
  for (const d of dates) expect([1, 4]).toContain(isoWeekday(d));
  const monday = (iso: string) => addDays(iso, 1 - isoWeekday(iso));
  const weeks = dates.map((d) => Math.round((Date.parse(monday(d)) - Date.parse(monday(dates[0]!))) / (7 * 86_400_000)));
  expect(weeks.every((w) => w % 2 === 0)).toBe(true);
  expect(weeks[3]).toBeGreaterThan(weeks[0]!);
  await page.context().close();
});

test("Completion mode shows no upcoming cards; completing late moves the series to today plus the interval", async ({ browser }) => {
  const { page, workspaceId } = await signedInPage(browser);
  await page.setViewportSize({ width: 1440, height: 900 });
  await showScheduledTasks(page); // the sidebar row is asserted after the task has a date
  const today = await todayIso(page);
  await createSeries(page, workspaceId, "Water", { from: addDays(today, -3), rrule: "FREQ=DAILY;INTERVAL=2", mode: "completion", timed: { minute: 10 * 60, dur: 60 } });
  const row = sidebar(page).getByRole("button", { name: "Water, repeats", exact: true });
  await expect(row).toBeVisible();
  const cards = calendar(page).locator(".card").filter({ hasText: "Water" });
  await expect(cards).toHaveCount(1);
  await expect(cardOn(page, addDays(today, -3), "Water")).not.toHaveClass(/virtual/);

  await row.locator("xpath=ancestor::*[@data-task-id][1]").getByRole("checkbox").click();
  // A done copy where it was due, the series two days after today (the interval after the completion).
  await expect(cardOn(page, addDays(today, -3), "Water")).toHaveClass(/done/);
  await expect(cardOn(page, addDays(today, 2), "Water").getByRole("button", { name: /, repeats$/ })).toHaveCount(1);
  expect((await counts(page, "Water")).virtual).toBe(0);
  await page.context().close();
});

test("⌘K Repeat: Daily on an undated task dates it today", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await page.setViewportSize({ width: 1440, height: 900 });
  await showScheduledTasks(page); // the sidebar row is asserted after the task has a date
  await createTasksIn(page, "Inbox", ["Water plants"]);
  await blur(page);
  await sidebar(page).getByRole("button", { name: "Water plants", exact: true }).focus(); // focus selects the task
  await page.keyboard.press(`${await modKey(page)}+k`);
  const palette = page.locator('[data-overlay="palette"]');
  await expect(palette).toBeVisible();
  await page.getByRole("combobox", { name: "Search or run a command" }).fill("Repeat: Daily");
  await palette.getByRole("option", { name: "Repeat: Daily" }).first().click();
  await expect(sidebar(page).getByRole("button", { name: "Water plants, repeats", exact: true })).toBeVisible();
  const today = await todayIso(page);
  await expect(dayColumn(page, today)).toBeVisible();
  await expect(calendar(page).locator(".bar").filter({ hasText: "Water plants" }).first()).toBeVisible();
  await page.context().close();
});

test("b on a series clears its repeat; ⌘Z brings the series back", async ({ browser }) => {
  const { page, day } = await dailySeries(browser, "Gym");
  const button = sidebar(page).getByRole("button", { name: "Gym, repeats", exact: true });
  await button.focus();
  await expect(button).toBeFocused();
  await pressKeys(page, ["b"]);
  await expect(notice(page, "Moved to backlog")).toBeVisible();
  await expect(calendar(page).locator(".card").filter({ hasText: "Gym" })).toHaveCount(0);
  await blur(page); // the row left the list: the focus fell into the search field
  await openBacklog(page);
  await expect(backlogPanel(page).getByRole("button", { name: "Gym", exact: true })).toBeVisible(); // no ", repeats": the rule is gone
  await undo(page);
  await expect(cardOn(page, day(0), "Gym").getByRole("button", { name: /, repeats$/ })).toHaveCount(1);
  await expect(cardOn(page, day(1), "Gym")).toHaveClass(/virtual/);
  await page.context().close();
});

test("a series in Europe/Berlin keeps 09:00 across the end of daylight saving time", async ({ browser }) => {
  const { page: seeder, workspaceId } = await signedInPage(browser);
  const context = await browser.newContext({ baseURL: seeder.url(), timezoneId: "Europe/Berlin", viewport: { width: 1440, height: 900 } });
  await context.addCookies(await seeder.context().cookies());
  const page = await context.newPage();
  await page.goto("/app/");
  await expect(page.locator("[data-testid=shell]")).toBeVisible();
  await expect(sidebar(page).getByRole("status")).toHaveCount(0);
  const range = await rangeOf(page);

  // The last Sunday of October (the clocks go back) that is still ahead (past occurrences are not drawn).
  const today = await todayIso(page);
  const year = Number(today.slice(0, 4));
  const lastSunday = (y: number) => {
    const d = `${y}-10-31`;
    return addDays(d, -(isoWeekday(d) % 7));
  };
  let change = lastSunday(year);
  if (Date.parse(change) < Date.parse(today) + 3 * 86_400_000) change = lastSunday(year + 1);
  await createSeries(page, workspaceId, "Review", { from: addDays(change, -2), rrule: "FREQ=DAILY", timed: { minute: 9 * 60, dur: 60 }, tz: "Europe/Berlin" });

  // Go to the day of the change with the month grid's keys.
  await blur(page);
  await pressKeys(page, ["g", "d"]);
  const dialog = page.getByRole("dialog", { name: "Go to date" });
  await expect(dialog).toBeVisible();
  const diff = Math.round((Date.parse(change) - Date.parse(today)) / 86_400_000);
  const weeks = Math.trunc(Math.abs(diff) / 7);
  const rest = Math.abs(diff) % 7;
  await pressKeys(page, [...Array(weeks).fill(diff < 0 ? "ArrowUp" : "ArrowDown"), ...Array(rest).fill(diff < 0 ? "ArrowLeft" : "ArrowRight")]);
  await expect(dialog.locator(`[role=gridcell][data-date="${change}"]`)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(dialog).toHaveCount(0);

  for (const n of [-1, 0, 1, 2]) {
    const card = cardOn(page, addDays(change, n), "Review");
    await expect(card).toHaveCount(1);
    await expect(card.locator(".time")).toHaveText(range(9 * 60, 10 * 60));
  }
  await context.close();
  await seeder.context().close();
});

test("a second device sees the same occurrences, and so does a reload", async ({ browser }) => {
  const { page, day, week } = await dailySeries(browser);
  const expectSeries = async (p: Page) => {
    await expect(cardOn(p, day(3), "Standup")).toHaveClass(/done/);
    await expect(cardOn(p, day(2), "Standup")).toHaveClass(/virtual/);
    await expect(cardOn(p, day(4), "Standup")).toHaveClass(/virtual/);
    await expect(cardOn(p, day(0), "Standup").getByRole("button", { name: /, repeats$/ })).toHaveCount(1);
  };
  await cardOn(page, day(3), "Standup").getByRole("checkbox").click(); // a copy and an exdate, to be sure those travel too
  await expect(cardOn(page, day(3), "Standup")).toHaveClass(/done/);

  const other = await browser.newContext({ baseURL: page.url(), viewport: { width: 1440, height: 900 } });
  await other.addCookies(await page.context().cookies());
  const second = await other.newPage();
  await second.goto("/app/");
  await expect(calendar(second)).toBeVisible();
  await showWeek(second, week);
  await expectSeries(second);

  await expect(page.locator('[data-sync="synced"]')).toBeAttached();
  await page.reload();
  await expect(calendar(page)).toBeVisible();
  await showWeek(page, week);
  await expectSeries(page);
  await other.close();
  await page.context().close();
});

test("on a phone a card opens the full-screen editor and the repeat section fits 375 px", async ({ browser }) => {
  const { page: desktop, workspaceId } = await signedInPage(browser);
  const today = await todayIso(desktop);
  await createSeries(desktop, workspaceId, "Standup", { from: today, rrule: "FREQ=DAILY", timed: { minute: 10 * 60, dur: 60 } });
  const context = await browser.newContext({ baseURL: desktop.url(), isMobile: true, hasTouch: true, viewport: { width: 375, height: 812 } });
  await context.addCookies(await desktop.context().cookies());
  const page = await context.newPage();
  await page.goto("/app/");
  await expect(page.locator("[data-testid=shell]")).toBeVisible();
  await page.getByRole("radiogroup", { name: "Pane" }).getByRole("radio", { name: "Calendar" }).tap();
  const button = cardOn(page, today, "Standup").getByRole("button", { name: /^Standup,/ });
  await expect(button).toBeVisible();
  await button.tap();
  const editor = fullEditor(page);
  await expect(editor.getByRole("textbox", { name: "Task title" })).toHaveValue("Standup");

  await editor.getByRole("button", { name: /^Schedule: / }).tap();
  const panel = page.getByRole("dialog", { name: "Schedule" });
  await expect(panel).toBeVisible();
  const section = panel.getByRole("region", { name: "Repeat" });
  await section.scrollIntoViewIfNeeded();
  await expect(section).toBeVisible();
  const fits = () =>
    section.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const inside = [...el.querySelectorAll<HTMLElement>("*")].every((c) => {
        const b = c.getBoundingClientRect();
        return b.width === 0 || (b.left >= -0.5 && b.right <= innerWidth + 0.5);
      });
      return { left: r.left, right: r.right, inside, scrolls: el.scrollWidth > el.clientWidth + 1 };
    });
  let box = await fits();
  expect(box.left).toBeGreaterThanOrEqual(0);
  expect(box.right).toBeLessThanOrEqual(375);
  expect(box.inside && !box.scrolls).toBe(true);
  // Custom is the widest state (every, unit, weekdays, ends).
  await section.getByRole("button", { name: /^Repeat: / }).tap();
  await page.getByRole("menu").locator("[role^=menuitem]").filter({ hasText: "Custom…" }).first().tap();
  await section.scrollIntoViewIfNeeded();
  box = await fits();
  expect(box.right).toBeLessThanOrEqual(375);
  expect(box.inside && !box.scrolls).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)).toBe(false);
  await context.close();
  await desktop.context().close();
});
