import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  addDays,
  bar,
  blur,
  calendar,
  calendarControls,
  card,
  compactEditor,
  createAllDayTask,
  createTasksIn,
  dayColumn,
  frame,
  fullEditor,
  leftDate,
  NO_SYNTHETIC_TOUCH_SCROLL,
  openEditor,
  ribbon,
  ribbonState,
  setSchedule,
  signedInPage,
  SYNTHETIC_TOUCH_SCROLL,
  todayIso,
  type ScheduleSteps,
} from "./session";

// The calendar grid in the shell (spec M3a §6.1–§6.4, §10.1), against the real stack, in Chromium
// (`auth`) and WebKit (`auth-webkit`): cards at their time, all-day bars in the header, side-by-side
// packing, the compact and full editor from a card, completing from a card, the views and N, period
// jumps and `t`, the month label's dropdown, the zoom anchored at the pointer, the per-device view state across a reload, the
// all-day lanes' own vertical scroll, a phone's Day view with a swipe, and the popover that stays put
// when its card moves.

/** Schedules the sidebar task `title` through the editor's panel, then closes the editor. */
async function schedule(page: Page, title: string, steps: ScheduleSteps): Promise<void> {
  const editor = await openEditor(page, title);
  await setSchedule(page, editor, steps);
  await page.keyboard.press("Escape");
  await expect(compactEditor(page)).toHaveCount(0);
}

const box = async (l: Locator) => (await l.boundingBox())!;

test("a timed task shows at its time, an all-day task in the header, and overlapping tasks in a cascade", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Call", "Review", "Conference"]);
  await schedule(page, "Call", { preset: "Today", allDay: false, start: "10:00", end: "11:00" });
  await schedule(page, "Review", { preset: "Today", allDay: false, start: "10:30", end: "11:30" });
  await schedule(page, "Conference", { preset: "Today" });

  const today = await todayIso(page);
  const column = await box(dayColumn(page, today));
  const call = await box(card(page, "Call"));
  const review = await box(card(page, "Review"));
  // At 1 px/min: 10:00 is 600 px below the column's top and 11:00 660 px; the card fills the hour but for a hair at
  // either end (the design's insets: not this spec's subject).
  expect(call.y - column.y).toBeGreaterThanOrEqual(600 - 0.5);
  expect(call.y - column.y).toBeLessThanOrEqual(600 + 3);
  expect(call.y + call.height - column.y).toBeGreaterThanOrEqual(660 - 3);
  expect(call.y + call.height - column.y).toBeLessThanOrEqual(660 + 0.5);
  expect(review.y - call.y).toBeCloseTo(30, 0);
  // Inside today's column, in a cascade (ADR 0082): Call from the left edge, Review a step in from it, so Call
  // keeps most of its width; both run to the same right edge, Review on top, so Call's top half hour shows it whole.
  for (const b of [call, review]) {
    expect(b.x).toBeGreaterThanOrEqual(column.x);
    expect(b.x + b.width).toBeLessThanOrEqual(column.x + column.width);
  }
  expect(call.width).toBeGreaterThan(column.width * 0.9);
  expect(review.x).toBeGreaterThan(call.x);
  expect(review.x).toBeLessThan(call.x + call.width / 2);
  expect(Math.abs(review.x + review.width - (call.x + call.width))).toBeLessThanOrEqual(1);
  // Where they overlap, Review is on top: it comes later in its day's DOM (same stacking level).
  const order = await dayColumn(page, today).evaluate((el) => [...el.querySelectorAll(".card")].map((c) => c.textContent ?? ""));
  expect(order.findIndex((t) => t.includes("Review"))).toBeGreaterThan(order.findIndex((t) => t.includes("Call")));

  // The all-day task is a bar in the header over today's column (right under its date), not a card.
  const conference = await box(bar(page, "Conference"));
  const date = await box(calendar(page).locator(`.date-cell[data-date="${today}"]`));
  expect(conference.x).toBeGreaterThanOrEqual(column.x - 0.5);
  expect(conference.x + conference.width).toBeLessThanOrEqual(column.x + column.width + 0.5);
  expect(conference.y).toBeGreaterThanOrEqual(date.y + date.height - 0.5);
  expect(conference.y).toBeLessThan(date.y + date.height + 24);
  await expect(card(page, "Conference")).toHaveCount(0);
  await page.context().close();
});

test("a card opens the compact editor beside it, a double-click the full one, and its checkbox completes it", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Call"]);
  await schedule(page, "Call", { preset: "Today", allDay: false, start: "10:00", end: "11:00" });

  const open = card(page, "Call").getByRole("button", { name: /^Call/ });
  await open.click();
  const editor = compactEditor(page);
  await expect(editor.getByRole("textbox", { name: "Task title" })).toHaveValue("Call");
  // Beside the card (right of it, or left where there is no room), never over it.
  const c = await box(card(page, "Call"));
  const e = await box(editor);
  expect(e.x >= c.x + c.width - 0.5 || e.x + e.width <= c.x + 0.5).toBe(true);
  await page.keyboard.press("Escape");
  await expect(editor).toHaveCount(0);

  await open.dblclick();
  await expect(fullEditor(page).getByRole("textbox", { name: "Task title" })).toHaveValue("Call");
  await page.keyboard.press("Escape");
  await expect(fullEditor(page)).toHaveCount(0);

  // Completing from the card: it stays, faded, its title whole (UX polish 3: no strike-through in the calendar).
  await card(page, "Call").getByRole("checkbox").click();
  await expect(card(page, "Call").getByRole("checkbox")).toBeChecked();
  await expect(card(page, "Call")).toHaveClass(/\bdone\b/);
  expect(Number(await card(page, "Call").evaluate((el) => getComputedStyle(el).opacity))).toBeLessThan(1);
  await expect(card(page, "Call").locator(".title")).toHaveCSS("text-decoration-line", "none");
  await expect(card(page, "Call").locator(".title .strike")).toHaveCount(0);
  await page.context().close();
});

test("d / w / m and the view menu change the days on screen; the view, N and the zoom survive a reload", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await blur(page);
  // One button naming the view (UX polish 4); its menu holds Day, Week and 2–14 days.
  const views = calendarControls(page).getByRole("button", { name: /^Calendar view/ });
  await expect(views).toHaveText("Week");
  expect((await ribbonState(page)).days).toBe(7);

  await page.keyboard.press("d");
  await expect(views).toHaveText("Day");
  await expect.poll(async () => (await ribbonState(page)).days).toBe(1);
  await page.keyboard.press("m");
  await expect(views).toHaveText("3 days");
  await expect.poll(async () => (await ribbonState(page)).days).toBe(3);
  await page.keyboard.press("w");
  await expect.poll(async () => (await ribbonState(page)).days).toBe(7);

  // The menu checks the view on screen; a count of days switches to it.
  await expect(views).toHaveText("Week");
  await views.click();
  await expect(page.getByRole("menuitemradio", { name: /^Week view/ })).toHaveAttribute("aria-checked", "true");
  await page.getByRole("menuitemradio", { name: /^5 days/ }).click();
  await expect(views).toHaveText("5 days");
  await expect.poll(async () => (await ribbonState(page)).days).toBe(5);

  // Zoom in with Ctrl + wheel, wait for it to be persisted, reload.
  const before = (await box(ribbon(page).locator(".body"))).height;
  const r = await box(ribbon(page));
  await page.mouse.move(r.x + r.width / 2, r.y + 300);
  await page.keyboard.down("Control");
  await frame(page); // WebKit's wheel listener follows Ctrl (see the Ctrl + wheel test)
  await page.mouse.wheel(0, -100);
  await page.keyboard.up("Control");
  await expect.poll(async () => (await box(ribbon(page).locator(".body"))).height).toBeGreaterThan(before * 1.2);
  const zoomed = (await box(ribbon(page).locator(".body"))).height;
  await expect
    .poll(() => page.evaluate(() => (JSON.parse(localStorage.getItem("tp.calendar") ?? "{}") as { pxPerMin?: number }).pxPerMin))
    .toBeCloseTo(zoomed / 1440, 2);

  await page.reload();
  await expect(views).toHaveText("5 days");
  await expect.poll(async () => (await ribbonState(page)).days).toBe(5);
  expect((await box(ribbon(page).locator(".body"))).height).toBeCloseTo(zoomed, 0);
  await page.context().close();
});

test("→ three times moves three periods from each target, then t goes back to the week of today", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await blur(page);
  const today = await todayIso(page);
  // Week view opens on the week start containing today.
  const start = (await leftDate(page))!;
  expect(start <= today && today <= addDays(start, 6)).toBe(true);

  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => leftDate(page), { timeout: 5000 }).toBe(addDays(start, 21));

  await page.keyboard.press("t");
  await expect.poll(() => leftDate(page), { timeout: 5000 }).toBe(start);
  await page.keyboard.press("ArrowLeft");
  await expect.poll(() => leftDate(page), { timeout: 5000 }).toBe(addDays(start, -7));

  // The toolbar does the same.
  await calendarControls(page).getByRole("button", { name: "Next period" }).click();
  await expect.poll(() => leftDate(page), { timeout: 5000 }).toBe(start);
  await page.context().close();
});

// UX polish 4: the month label opens a month grid; a day clicked there moves the calendar to its week
// (a near day is a smooth jump: the calendar's focus after it must not stop it).
test("the month label's dropdown: a day next month clicked, the calendar shows its week, focused", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await blur(page);
  const start = (await leftDate(page))!;
  const month = calendarControls(page).locator("button.month");
  await month.click();
  const menu = page.getByRole("dialog", { name: "Go to date" });
  await expect(menu).toBeVisible();
  await expect(menu.locator('[role=gridcell][aria-selected="true"]').first()).toHaveAttribute("data-date", start);
  await menu.getByRole("button", { name: "Next month" }).click();
  const day = menu.locator('[role=gridcell]:not([data-outside])[data-date$="-03"]');
  const target = (await day.getAttribute("data-date"))!;
  // The week start: the first day of its row in the grid.
  const weekStart = (await day.locator("xpath=..").locator("[role=gridcell]").first().getAttribute("data-date"))!;
  await day.click();
  await expect(menu).toHaveCount(0);
  await expect.poll(() => leftDate(page), { timeout: 5000 }).toBe(weekStart);
  await expect(calendar(page).locator(`.date-cell[data-date="${target}"]`)).toBeInViewport();
  await expect(ribbon(page)).toBeFocused();
  await page.context().close();
});

test("Ctrl + wheel zooms about the minute under the pointer", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Call"]);
  await schedule(page, "Call", { preset: "Today", allDay: false, start: "10:00", end: "11:00" });
  await blur(page);
  // 10:00 on screen whatever the time now (the calendar opens with the current time a third down).
  await ribbon(page).evaluate((el) => (el.scrollTop = 540));

  const before = await box(card(page, "Call"));
  const y = before.y + 1;
  await page.mouse.move(before.x + 5, y);
  await page.keyboard.down("Control");
  // WebKit attaches the zoom's wheel listener on Ctrl's keydown and its scrolling learns of it at the
  // next rendering update (a hand holds Ctrl that long before the wheel turns).
  await frame(page);
  await page.mouse.wheel(0, -60);
  await page.keyboard.up("Control");
  await expect.poll(async () => (await box(card(page, "Call"))).height).toBeGreaterThan(before.height * 1.2);
  const after = await box(card(page, "Call"));
  // The card's top (10:00, under the pointer) stays where it was.
  expect(Math.abs(after.y - before.y)).toBeLessThanOrEqual(2);
  await page.context().close();
});

test("the all-day lanes scroll when the bars need more lanes than they show; the gutter toggle fits them and collapses", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["One", "Two", "Three"]);
  for (const t of ["One", "Two", "Three"]) await schedule(page, t, { preset: "Today" });

  // Collapsed: two lanes show, every bar is rendered, the third lane scrolls (and a fade says so).
  const lanes = calendar(page).locator("[data-header-box]");
  await expect(calendar(page).locator(".bar")).toHaveCount(3);
  await expect(calendar(page).locator(".date-cell button:not(.date-label)")).toHaveCount(0); // no "+N"
  await expect(calendar(page).locator(".header .fade")).toHaveCount(1);
  const shown = await box(lanes);
  const below = (await Promise.all(["One", "Two", "Three"].map((t) => box(bar(page, t))))).sort((a, b) => b.y - a.y)[0]!;
  expect(below.y).toBeGreaterThanOrEqual(shown.y + shown.height - 3); // its lane's 2 px top inset peeks below the shown lanes
  const ribbonTop = await ribbon(page).evaluate((el) => el.scrollTop);

  // A real wheel over the lanes scrolls them, not the grid.
  await page.mouse.move(below.x + below.width / 2, shown.y + 12);
  await page.mouse.wheel(0, 28);
  await expect.poll(() => lanes.evaluate((el) => el.scrollTop)).toBe(28);
  await expect(calendar(page).locator(".header .fade")).toHaveCount(0);
  expect(await ribbon(page).evaluate((el) => el.scrollTop)).toBe(ribbonTop);
  const third = (await Promise.all(["One", "Two", "Three"].map((t) => box(bar(page, t))))).sort((a, b) => b.y - a.y)[0]!;
  expect(third.y + third.height).toBeLessThanOrEqual(shown.y + shown.height + 1);

  // Expanded: every lane and a free one fit, nothing scrolls; collapsed again: two lanes and the scroll.
  await calendar(page).getByRole("button", { name: "Expand all-day lane: 1 more" }).click();
  await expect.poll(async () => (await box(lanes)).height).toBe(4 * 28 + 4);
  await expect(calendar(page).locator(".header .fade")).toHaveCount(0);
  for (const t of ["One", "Two", "Three"]) await expect(bar(page, t)).toBeVisible();
  await calendar(page).getByRole("button", { name: "Collapse all-day lane" }).click();
  await expect.poll(async () => (await box(lanes)).height).toBe(2 * 28 + 4);
  await expect(calendar(page).locator(".header .fade")).toHaveCount(1);
  await page.context().close();
});

test("changing the task's date in the popover leaves the popover where it is", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Call"]);
  await schedule(page, "Call", { preset: "Today", allDay: false, start: "10:00", end: "11:00" });
  const today = await todayIso(page);

  await card(page, "Call").getByRole("button", { name: /^Call/ }).click();
  const editor = compactEditor(page);
  await expect(editor.getByRole("textbox", { name: "Task title" })).toHaveValue("Call");
  await expect(editor.getByRole("textbox", { name: "Description" })).toBeVisible(); // it comes later and gives the popover its height
  const at = await box(editor);
  await setSchedule(page, editor, { preset: "Tomorrow" });
  // The card left today's column (to tomorrow's, or out of the rendered window).
  await expect(dayColumn(page, today).locator(".card")).toHaveCount(0);
  await expect(editor).toBeVisible();
  const now = await box(editor);
  expect(Math.abs(now.x - at.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(now.y - at.y)).toBeLessThanOrEqual(1);
  await page.context().close();
});

test("changing the task's time on the same day leaves the popover where it is; the next click on the card anchors it there", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Call"]);
  await schedule(page, "Call", { preset: "Today", allDay: false, start: "10:00", end: "11:00" });
  // 10:00 and 13:00 on screen whatever the time now.
  await ribbon(page).evaluate((el) => (el.scrollTop = 540));

  const open = card(page, "Call").getByRole("button", { name: /^Call/ });
  await open.click();
  const editor = compactEditor(page);
  await expect(editor.getByRole("textbox", { name: "Task title" })).toHaveValue("Call");
  await expect(editor.getByRole("textbox", { name: "Description" })).toBeVisible(); // it comes later and gives the popover its height
  const at = await box(editor);
  const before = await box(card(page, "Call"));
  await setSchedule(page, editor, { start: "13:00", end: "14:00" });
  // The same card moved down three hours (180 px at 1 px/min), the popover did not, also after
  // something that makes it re-measure its anchor (a scroll of a pixel).
  await expect.poll(async () => (await box(card(page, "Call"))).y - before.y).toBeCloseTo(180, 0);
  await ribbon(page).evaluate((el) => (el.scrollTop += 1));
  await frame(page);
  await frame(page);
  await expect(editor).toBeVisible();
  const now = await box(editor);
  expect(Math.abs(now.x - at.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(now.y - at.y)).toBeLessThanOrEqual(1);

  // A click on the card (the next task.open) anchors the popover beside it again.
  await open.click();
  const moved = await box(card(page, "Call"));
  await expect.poll(async () => Math.abs((await box(editor)).y - moved.y)).toBeLessThanOrEqual(1);
  await page.context().close();
});

// The two phone tests share a worker: a touch gesture synthesized in one emulated phone is not
// reliable while another phone page takes touches in a parallel worker (seen: the swipe never settled).
test.describe("a phone", () => {
  test.describe.configure({ mode: "default" });

  test("a phone opens Day and a swipe settles on the next day", async ({ browser, browserName }) => {
    test.skip(browserName === "chromium" && !SYNTHETIC_TOUCH_SCROLL, NO_SYNTHETIC_TOUCH_SCROLL);
    const { page: desktop } = await signedInPage(browser);
    const context = await browser.newContext({ baseURL: desktop.url(), isMobile: true, hasTouch: true, viewport: { width: 375, height: 812 } });
    await context.addCookies(await desktop.context().cookies());
    const page = await context.newPage();
    await page.goto("/app/");
    await expect(page.locator("[data-testid=shell]")).toBeVisible();
    await page.getByRole("radiogroup", { name: "Pane" }).getByRole("radio", { name: "Calendar" }).tap();
    await expect(calendar(page)).toBeVisible();

    await expect(calendarControls(page).getByRole("button", { name: /^Calendar view/ })).toHaveText("Day");
    const today = await todayIso(page);
    await expect.poll(() => leftDate(page)).toBe(today);
    const { colW } = await ribbonState(page);

    // A swipe of 75 % of a column to the left settles on tomorrow's edge (Chromium: the ribbon at the
    // rest, in JS, past 50 %; WebKit: CSS snapping). 75 %, not 60 %: under load the synthetic gesture
    // lands short of its distance, and the margin past half a column was too thin (flaked 1 run in 5);
    // the swipe's momentum stays well short of a whole column more.
    const r = await box(ribbon(page));
    const x = r.x + r.width * 0.8;
    const y = r.y + r.height * 0.6;
    if (browserName === "chromium") {
      const cdp = await context.newCDPSession(page);
      await cdp.send("Input.synthesizeScrollGesture", { x, y, xDistance: -colW * 0.75, yDistance: 0, gestureSourceType: "touch", speed: 800 });
    } else {
      // Playwright has no touch swipe (nor a wheel) in mobile WebKit: a partial scroll, then the snap.
      await ribbon(page).evaluate((el, dx) => el.scrollBy({ left: dx, behavior: "instant" }), colW * 0.75);
    }
    await expect.poll(() => leftDate(page), { timeout: 5000 }).toBe(addDays(today, 1));
    await context.close();
    await desktop.context().close();
  });

  test("on a coarse pointer the border's 44 px grip is in the gutter only: bars, the toggle and the grid under the header keep their touches", async ({ browser, browserName }) => {
    test.skip(browserName === "chromium" && !SYNTHETIC_TOUCH_SCROLL, NO_SYNTHETIC_TOUCH_SCROLL);
    const { page: desktop, workspaceId } = await signedInPage(browser);
    const today = await todayIso(desktop);
    for (const title of ["Aa", "Bb", "Cc"]) await createAllDayTask(desktop, workspaceId, title, today);
    const context = await browser.newContext({ baseURL: desktop.url(), isMobile: true, hasTouch: true, viewport: { width: 375, height: 812 } });
    await context.addCookies(await desktop.context().cookies());
    const page = await context.newPage();
    await page.goto("/app/");
    await expect(page.locator("[data-testid=shell]")).toBeVisible();
    await page.getByRole("radiogroup", { name: "Pane" }).getByRole("radio", { name: "Calendar" }).tap();
    await expect(calendar(page)).toBeVisible();
    await expect(calendar(page).locator(".bar")).toHaveCount(3); // the third below the two lanes shown: they scroll
    await expect(calendar(page).locator(".toggle")).toBeVisible();

    const taken = (x: number, y: number) => page.evaluate(([px, py]) => document.elementFromPoint(px!, py!)?.closest("[data-header-border]") != null, [x, y]);
    const center = async (l: Locator) => {
      const b = await box(l);
      return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
    };
    const headerBox = await box(calendar(page).locator("[data-header-box]"));
    const bottom = headerBox.y + headerBox.height;

    // The grip: a 44 × 44 hit area centred on the border, over the gutter column.
    const grip = await box(calendar(page).locator(".border-grip"));
    expect(grip.width).toBe(44);
    expect(grip.height).toBe(44);
    expect(Math.abs(grip.y + grip.height / 2 - bottom)).toBeLessThanOrEqual(1.5);
    const gutter = await box(calendar(page).locator(".corner"));
    expect(grip.x).toBeGreaterThanOrEqual(gutter.x);
    expect(grip.x + grip.width).toBeLessThanOrEqual(gutter.x + gutter.width);
    // Below the border the grip is bare (above it the toggle's own target stacks over it).
    expect(await taken(grip.x + 22, grip.y + 36)).toBe(true);
    expect(await calendar(page).locator(".border-grip").evaluate((el) => getComputedStyle(el).touchAction)).toBe("none");

    // Everything else keeps its touches: the plain zone does not change them...
    expect(await calendar(page).locator(".border-zone").evaluate((el) => getComputedStyle(el).touchAction)).toBe("auto");
    // ...a bar in the last lane shown, the corner's toggle, and the grid just under the header are not the border's.
    const bars = await calendar(page).locator(".bar").all();
    const lastLane = (await Promise.all(bars.map(box))).filter((b) => b.y + b.height <= bottom + 1).sort((a, b) => b.y - a.y)[0]!;
    expect(await taken(lastLane.x + lastLane.width / 2, lastLane.y + lastLane.height / 2)).toBe(false);
    const toggle = await center(calendar(page).locator(".toggle"));
    expect(await taken(toggle.x, toggle.y)).toBe(false);
    for (const dy of [8, 14, 20]) expect(await taken(headerBox.x + headerBox.width / 2, bottom + dy)).toBe(false);

    // A touch on the grip drags the border (Chromium: real touch events through CDP).
    if (browserName === "chromium") {
      const cdp = await context.newCDPSession(page);
      // First, a vertical touch pan over the lanes scrolls them to the third bar (owner 2026-11-17).
      const lanes = calendar(page).locator("[data-header-box]");
      expect(await lanes.evaluate((el) => el.classList.contains("scrolls"))).toBe(true);
      await cdp.send("Input.synthesizeScrollGesture", { x: lastLane.x + lastLane.width / 2, y: headerBox.y + 16, xDistance: 0, yDistance: -40, gestureSourceType: "touch", speed: 400 });
      await expect.poll(() => lanes.evaluate((el) => el.scrollTop)).toBeGreaterThanOrEqual(28); // a coarse pointer's 44 px checkbox target may reach a px past the last lane
      await expect(page.locator(".bar.lifted")).toHaveCount(0);
      const gx = grip.x + 22;
      const gy = grip.y + 36;
      const touch = (type: "touchStart" | "touchMove" | "touchEnd", y: number) =>
        cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x: gx, y }] });
      await touch("touchStart", gy);
      // 48 px rounds to two 28 px lanes: four lanes and the padding.
      for (const dy of [6, 20, 48]) await touch("touchMove", gy + dy);
      await frame(page);
      expect((await box(calendar(page).locator("[data-header-box]"))).height).toBe(4 * 28 + 4);
      await touch("touchEnd", gy + 48);
      await expect.poll(async () => (await box(calendar(page).locator("[data-header-box]"))).height).toBe(4 * 28 + 4);
    }
    await context.close();
    await desktop.context().close();
  });
});
