import { expect, test, type Locator, type Page } from "@playwright/test";
import { HEADER_HOLD_MS } from "../src/lib/model/gesture";
import {
  addDays,
  bar,
  calendar,
  card,
  compactEditor,
  createAllDayTask,
  createTimedTasks,
  dayColumn,
  frame,
  fullEditor,
  leftDate,
  ribbon,
  signedInPage,
  taskRow,
  undo,
} from "./session";

// Calendar gestures by mouse (M3b spec §5.2, Tasks 5 and 6) against the real stack, in Chromium (`auth`)
// and WebKit (`auth-webkit`): move a card to another day and time, resize it by its top and
// bottom edges, stretch an all-day bar, move a card into the header and a bar into the grid, one
// ⌘Z per gesture, Esc mid-drag; a second browser context of the same user sees each change.

const box = async (l: Locator) => (await l.boundingBox())!;

/** The grid scrolled so 08:00 is at its top (1 px a minute), and one day column's width. */
async function prepare(page: Page): Promise<number> {
  await ribbon(page).evaluate((el) => (el.scrollTop = 480));
  await frame(page);
  return (await box(calendar(page).locator(".date-cell").first())).width;
}

/**
 * A mouse drag from (x, y) by (dx, dy): 6 px past the threshold along the drag's own direction (a
 * resize zone dragged across its own axis is a move, so the first movement must go the gesture's
 * way, as a hand does), then there in `steps`; a frame before the release. (A path through the
 * 40 px under the header would auto-scroll the grid up on its way.)
 */
async function drag(page: Page, x: number, y: number, dx: number, dy: number, release: (page: Page) => Promise<void> = (p) => p.mouse.up(), steps = 8) {
  const len = Math.hypot(dx, dy) || 1;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + (6 * dx) / len, y + (6 * dy) / len, { steps: 2 });
  await page.mouse.move(x + dx, y + dy, { steps });
  await frame(page);
  await release(page);
}

/** A release after resting on the header, which a drag from the grid needs to take it (`HEADER_HOLD_MS`, owner 2026-12-16). */
const restThenRelease = async (p: Page) => {
  await p.waitForTimeout(HEADER_HOLD_MS + 100);
  await p.mouse.up();
};

/** The card `title` on the ISO `date`, starting at `minute` (its `--start-min`). */
async function expectCard(page: Page, date: string, title: string, minute: number, dur: number) {
  const c = dayColumn(page, date).locator(".card").filter({ hasText: title });
  await expect(c).toHaveCount(1, { timeout: 10_000 });
  await expect.poll(() => c.evaluate((el) => (el as HTMLElement).style.getPropertyValue("--start-min")), { timeout: 10_000 }).toBe(String(minute));
  await expect.poll(() => c.evaluate((el) => (el as HTMLElement).style.getPropertyValue("--dur-min")), { timeout: 10_000 }).toBe(String(dur));
}

/** A second device of the same user on the calendar (Week). */
async function secondPage(page: Page): Promise<Page> {
  const other = await page.context().browser()!.newContext({ baseURL: page.url() });
  await other.addCookies(await page.context().cookies());
  const second = await other.newPage();
  await second.goto("/app/");
  await expect(calendar(second)).toBeVisible();
  return second;
}

test("a card moves to another day and time and resizes by its top and bottom edges; one ⌘Z per gesture; a second device sees each", async ({ browser }) => {
  const { page, workspaceId } = await signedInPage(browser);
  const left = (await leftDate(page))!;
  await createTimedTasks(page, workspaceId, [{ date: addDays(left, 1), minute: 600, dur: 60 }], "Call");
  const title = `Call ${addDays(left, 1)} #1`;
  const second = await secondPage(page);
  await expectCard(page, addDays(left, 1), title, 600, 60);
  const colW = await prepare(page);

  // Move: two days right, three hours down.
  let c = await box(card(page, title));
  await drag(page, c.x + c.width / 2, c.y + c.height / 2, 2 * colW, 180);
  await expectCard(page, addDays(left, 3), title, 780, 60);
  await expectCard(second, addDays(left, 3), title, 780, 60);
  // The click after the drag was swallowed: no editor opened.
  await expect(compactEditor(page)).toHaveCount(0);

  // Top edge up an hour: 12:00–14:00.
  c = await box(card(page, title));
  await drag(page, c.x + c.width - 8, c.y + 2, 0, -60);
  await expectCard(page, addDays(left, 3), title, 720, 120);
  await expectCard(second, addDays(left, 3), title, 720, 120);

  // Bottom edge down half an hour: 12:00–14:30.
  c = await box(card(page, title));
  await drag(page, c.x + c.width - 8, c.y + c.height - 2, 0, 30);
  await expectCard(page, addDays(left, 3), title, 720, 150);
  await expectCard(second, addDays(left, 3), title, 720, 150);

  // One ⌘Z per gesture, newest first.
  await undo(page);
  await expectCard(page, addDays(left, 3), title, 720, 120);
  await undo(page);
  await expectCard(page, addDays(left, 3), title, 780, 60);
  await undo(page);
  await expectCard(page, addDays(left, 1), title, 600, 60);
  await expectCard(second, addDays(left, 1), title, 600, 60);
  await second.context().close();
  await page.context().close();
});

test("an all-day bar stretches; a card moved into the header turns all-day, a bar moved into the grid timed; one ⌘Z each", async ({ browser }) => {
  const { page, workspaceId } = await signedInPage(browser);
  const left = (await leftDate(page))!;
  await createAllDayTask(page, workspaceId, "Trip", addDays(left, 1));
  await createTimedTasks(page, workspaceId, [{ date: addDays(left, 2), minute: 600, dur: 60 }], "Call");
  const call = `Call ${addDays(left, 2)} #1`;
  const second = await secondPage(page);
  await expect(bar(page, "Trip")).toHaveCount(1, { timeout: 10_000 });
  await expectCard(page, addDays(left, 2), call, 600, 60);
  const colW = await prepare(page);
  const date = (iso: string) => calendar(page).locator(`.date-cell[data-date="${iso}"]`);
  /** A bar's first and last day, from where it sits under the date row. */
  const span = async (p: Page, title: string) => {
    const b = await box(bar(p, title));
    const cells = await calendar(p).locator(".date-cell[data-date]").evaluateAll((els) =>
      els.map((e) => ({ date: (e as HTMLElement).dataset.date!, ...e.getBoundingClientRect().toJSON() })),
    );
    const hit = (x: number) => cells.find((c) => x >= c.x && x < c.x + c.width)?.date;
    return [hit(b.x + 4), hit(b.x + b.width - 4)];
  };

  // Stretch Trip's end two days right.
  let b = await box(bar(page, "Trip"));
  await drag(page, b.x + b.width - 2, b.y + b.height / 2, 2 * colW, 0);
  await expect.poll(() => span(page, "Trip")).toEqual([addDays(left, 1), addDays(left, 3)]);
  await expect.poll(() => span(second, "Trip"), { timeout: 10_000 }).toEqual([addDays(left, 1), addDays(left, 3)]);

  // The card into the header over the day after it: all-day there.
  const c = await box(card(page, call));
  const header = await box(calendar(page).locator("[data-header-box]"));
  const target = await box(date(addDays(left, 3)));
  await drag(page, c.x + c.width / 2, c.y + c.height / 2, target.x + target.width / 2 - (c.x + c.width / 2), header.y + header.height / 2 - (c.y + c.height / 2), restThenRelease);
  await expect(bar(page, call)).toHaveCount(1);
  await expect(card(page, call)).toHaveCount(0);
  await expect.poll(() => span(page, call)).toEqual([addDays(left, 3), addDays(left, 3)]);
  await expect(bar(second, call)).toHaveCount(1, { timeout: 10_000 });

  // Trip into the grid, on the fifth day at 10:00: timed, the default hour.
  b = await box(bar(page, "Trip"));
  const column = await box(dayColumn(page, addDays(left, 4)));
  const from = { x: b.x + colW / 2, y: b.y + b.height / 2 };
  await drag(page, from.x, from.y, column.x + column.width / 2 - from.x, column.y + 600 + 5 - from.y, undefined, 1);
  await expectCard(page, addDays(left, 4), "Trip", 600, 60);
  await expectCard(second, addDays(left, 4), "Trip", 600, 60);

  // One ⌘Z per gesture.
  await undo(page);
  await expect(bar(page, "Trip")).toHaveCount(1);
  await expect.poll(() => span(page, "Trip")).toEqual([addDays(left, 1), addDays(left, 3)]);
  await undo(page);
  await expectCard(page, addDays(left, 2), call, 600, 60);
  await undo(page);
  await expect.poll(() => span(page, "Trip")).toEqual([addDays(left, 1), addDays(left, 1)]);
  await expect.poll(() => span(second, "Trip"), { timeout: 10_000 }).toEqual([addDays(left, 1), addDays(left, 1)]);
  await second.context().close();
  await page.context().close();
});

test("Esc mid-drag leaves the card where it was and opens nothing", async ({ browser }) => {
  const { page, workspaceId } = await signedInPage(browser);
  const left = (await leftDate(page))!;
  await createTimedTasks(page, workspaceId, [{ date: addDays(left, 1), minute: 600, dur: 60 }], "Call");
  const title = `Call ${addDays(left, 1)} #1`;
  await expectCard(page, addDays(left, 1), title, 600, 60);
  const colW = await prepare(page);
  const c = await box(card(page, title));
  await drag(page, c.x + c.width / 2, c.y + c.height / 2, colW, 120, async (p) => {
    await expect(ribbon(p).locator(".ghost")).toHaveCount(1);
    await p.keyboard.press("Escape");
    await expect(ribbon(p).locator(".ghost")).toHaveCount(0);
    await p.mouse.up();
  });
  await frame(page);
  await expectCard(page, addDays(left, 1), title, 600, 60);
  await expect(compactEditor(page)).toHaveCount(0);
  await expect(fullEditor(page)).toHaveCount(0);
  await page.context().close();
});

test("moving the open task's card keeps the compact editor where it was (P19): the click after the drop does not re-anchor it", async ({ browser }) => {
  const { page, workspaceId } = await signedInPage(browser);
  const left = (await leftDate(page))!;
  await createTimedTasks(page, workspaceId, [{ date: addDays(left, 1), minute: 600, dur: 60 }], "Call");
  const title = `Call ${addDays(left, 1)} #1`;
  await expectCard(page, addDays(left, 1), title, 600, 60);
  await prepare(page);
  await card(page, title).getByRole("button", { name: new RegExp(`^${title}`) }).click();
  const editor = compactEditor(page);
  await expect(editor.getByRole("textbox", { name: "Task title" })).toHaveValue(title);
  await frame(page);
  const before = await box(editor);

  const c = await box(card(page, title));
  await drag(page, c.x + c.width / 2, c.y + c.height / 2, 0, 120);
  await expectCard(page, addDays(left, 1), title, 720, 60);
  // A few frames for a re-anchor (and Floating UI's update) to land, if any.
  await frame(page);
  await frame(page);
  await expect(editor).toHaveCount(1);
  const after = await box(editor);
  expect(Math.abs(after.x - before.x)).toBeLessThan(1);
  expect(Math.abs(after.y - before.y)).toBeLessThan(1);

  // A plain click on the moved card still opens (re-anchors) the editor there.
  await card(page, title).getByRole("button", { name: new RegExp(`^${title}`) }).click();
  await frame(page);
  await expect.poll(async () => (await box(editor)).y).toBeGreaterThan(before.y + 60);
  await page.context().close();
});

test("drawing on an empty slot and naming it creates a task on the calendar; a click on a header cell makes an all-day one; one ⌘Z each", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  const left = (await leftDate(page))!;
  await prepare(page);
  const draft = ribbon(page).locator(".draft input");

  // Draw 10:00–11:30 on the second day: the draft takes the focus; naming it and Enter creates it.
  const column = await box(dayColumn(page, addDays(left, 1)));
  await drag(page, column.x + column.width / 2, column.y + 601, 0, 88);
  await expect(draft).toBeFocused();
  await expect(draft).toHaveAccessibleName(/^New task, .*10:00.*11:30/);
  await page.keyboard.type("Drawn");
  await page.keyboard.press("Enter");
  await expect(draft).toHaveCount(0);
  await expectCard(page, addDays(left, 1), "Drawn", 600, 90);
  await expect(taskRow(page, "Drawn")).toHaveCount(0); // it has a time: the sidebar lists only tasks without one by default

  // A click on an empty header cell: an all-day draft over that day.
  const cell = await box(calendar(page).locator(`.date-cell[data-date="${addDays(left, 2)}"]`));
  const header = await box(calendar(page).locator("[data-header-box]"));
  await page.mouse.click(cell.x + cell.width / 2, header.y + header.height - 10);
  await expect(draft).toBeFocused();
  await page.keyboard.type("Away");
  await page.keyboard.press("Enter");
  await expect(bar(page, "Away")).toHaveCount(1);
  await expect(taskRow(page, "Away")).toHaveCount(0);

  // One ⌘Z each, newest first.
  await undo(page);
  await expect(bar(page, "Away")).toHaveCount(0);
  await expect(taskRow(page, "Away")).toHaveCount(0);
  await undo(page);
  await expect(card(page, "Drawn")).toHaveCount(0);
  await expect(taskRow(page, "Drawn")).toHaveCount(0);
  await page.context().close();
});

test("Esc discards a draft and a press outside creates a titled one", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  const left = (await leftDate(page))!;
  await prepare(page);
  const draft = ribbon(page).locator(".draft input");
  const column = await box(dayColumn(page, addDays(left, 1)));
  await page.mouse.click(column.x + column.width / 2, column.y + 607);
  await expect(draft).toBeFocused();
  await expect(draft).toHaveAccessibleName(/10:00.*11:00/);
  await page.keyboard.press("Escape");
  await expect(draft).toHaveCount(0);
  await expect(card(page, "Kept")).toHaveCount(0);

  await page.mouse.click(column.x + column.width / 2, column.y + 607);
  await expect(draft).toBeFocused();
  await page.keyboard.type("Kept");
  // A press on a different slot: the titled draft is created, the press opens a new draft there.
  await page.mouse.click(column.x + column.width / 2, column.y + 900);
  await expectCard(page, addDays(left, 1), "Kept", 600, 60);
  await expect(taskRow(page, "Kept")).toHaveCount(0);
  await page.context().close();
});

test("dragging the header's bottom border resizes it in whole lanes; the height survives a reload", async ({ browser }) => {
  const { page, workspaceId } = await signedInPage(browser);
  // Five bars on a day on screen: the header may grow to six lanes (five and a free one); the
  // collapsed cap is two (the default), so two show.
  const day = addDays((await leftDate(page))!, 1);
  for (const t of ["A", "B", "C", "D", "E"]) await createAllDayTask(page, workspaceId, t, day);
  await expect(bar(page, "E")).toHaveCount(1, { timeout: 10_000 });
  const headerBox = calendar(page).locator("[data-header-box]");
  const zone = calendar(page).locator(".border-zone");
  await expect.poll(async () => (await box(headerBox)).height).toBe(2 * 28 + 4); // two lanes and the padding

  // Down 2 lanes (48 px rounds to two 28 px lanes); the header follows the pointer live and is kept on the drop.
  const z = await box(zone);
  const x = z.x + z.width / 2;
  const y = z.y + z.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + 6, { steps: 2 });
  await page.mouse.move(x, y + 48, { steps: 8 });
  await frame(page);
  expect((await box(headerBox)).height).toBe(4 * 28 + 4);
  await page.mouse.up();
  await expect.poll(async () => (await box(headerBox)).height).toBe(4 * 28 + 4);

  await page.reload();
  await expect(calendar(page)).toBeVisible();
  await expect.poll(async () => (await box(headerBox)).height).toBe(4 * 28 + 4);

  // Up past the top: one lane at least.
  const z2 = await box(zone);
  await drag(page, z2.x + z2.width / 2, z2.y + z2.height / 2, 0, -200);
  await expect.poll(async () => (await box(headerBox)).height).toBe(28 + 4);
  await page.context().close();
});

// Header order (spec 2026-11-18, ADR 0021): a bar dragged up in its day stays there after a reload,
// on a second device, and one ⌘Z puts it back (the list order staying put is the commands' unit test).
test("a bar dragged above another in its day shows on a second device, one ⌘Z restores it, and the place survives a reload", async ({ browser }) => {
  const { page, workspaceId } = await signedInPage(browser);
  const left = (await leftDate(page))!;
  const day = addDays(left, 1);
  await createAllDayTask(page, workspaceId, "Alpha", day);
  await createAllDayTask(page, workspaceId, "Beta", day);
  await expect(bar(page, "Beta")).toHaveCount(1, { timeout: 10_000 });
  const second = await secondPage(page);
  await expect(bar(second, "Beta")).toHaveCount(1, { timeout: 10_000 });
  await prepare(page);
  const above = async (p: Page, a: string, b: string) => (await box(bar(p, a))).y < (await box(bar(p, b))).y;
  await expect.poll(() => above(page, "Alpha", "Beta")).toBe(true);

  const moveBetaUp = async () => {
    const a = await box(bar(page, "Alpha"));
    const b = await box(bar(page, "Beta"));
    await drag(page, b.x + b.width / 2, b.y + b.height / 2, 0, a.y + 3 - (b.y + b.height / 2));
  };
  await moveBetaUp();
  await expect.poll(() => above(page, "Beta", "Alpha")).toBe(true);
  await expect.poll(() => above(second, "Beta", "Alpha"), { timeout: 10_000 }).toBe(true);

  // One ⌘Z puts it back on both devices (the history lives in the page: undo before the reload).
  await undo(page);
  await expect.poll(() => above(page, "Alpha", "Beta")).toBe(true);
  await expect.poll(() => above(second, "Alpha", "Beta"), { timeout: 10_000 }).toBe(true);

  await moveBetaUp();
  await expect.poll(() => above(page, "Beta", "Alpha")).toBe(true);
  await expect(page.locator('[data-sync="synced"]')).toBeAttached({ timeout: 10_000 });
  await page.reload();
  await expect(bar(page, "Beta")).toHaveCount(1, { timeout: 10_000 });
  await expect.poll(() => above(page, "Beta", "Alpha")).toBe(true);
  await second.context().close();
  await page.context().close();
});

test("a card dragged into the header between two bars lands between them; one ⌘Z puts it back in the grid", async ({ browser }) => {
  const { page, workspaceId } = await signedInPage(browser);
  const left = (await leftDate(page))!;
  const day = addDays(left, 1);
  await createAllDayTask(page, workspaceId, "Alpha", day);
  await createAllDayTask(page, workspaceId, "Beta", day);
  await createTimedTasks(page, workspaceId, [{ date: day, minute: 600, dur: 60 }], "Call");
  const call = `Call ${day} #1`;
  await expect(bar(page, "Beta")).toHaveCount(1, { timeout: 10_000 });
  await expectCard(page, day, call, 600, 60);
  await prepare(page);
  const beta = await box(bar(page, "Beta"));
  const c = await box(card(page, call));
  await drag(page, c.x + c.width / 2, c.y + c.height / 2, 0, beta.y + 3 - (c.y + c.height / 2), restThenRelease);
  await expect(bar(page, call)).toHaveCount(1, { timeout: 10_000 });
  const y = async (title: string) => (await box(bar(page, title))).y;
  await expect.poll(async () => (await y("Alpha")) < (await y(call)) && (await y(call)) < (await y("Beta"))).toBe(true);
  await undo(page);
  await expectCard(page, day, call, 600, 60);
  await page.context().close();
});
