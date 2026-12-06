import { expect, test, type Page } from "@playwright/test";
import { blur, calendar, card, compactEditor, createSeries, createTasksIn, listRow, modKey, notice, signedInPage, sidebar, taskRow, todayIso, undo } from "./session";
import { AUTH_ORIGIN } from "./stack";

// Notes through the real app and server (notes spec 2026-11-20 §5, §7): a task converted to a note by ⌘K shows the
// note mark in the checkbox's place, leaves the list's count and comes back with ⌘Z; a scheduled repeating task
// converted from its card's compact editor leaves the calendar with its occurrences, the notice says so and Undo
// brings it all back; a note survives a reload and reaches a second device. The browser tests of `widgets/TaskRow`,
// `widgets/TaskEditor`, `features/calendar/GesturesDrop` and the palette cover the rest of the surfaces.

const palette = (page: Page) => page.locator('[data-overlay="palette"]');
const field = (page: Page) => page.getByRole("combobox", { name: "Search or run a command" });
const mark = (page: Page, title: string) => taskRow(page, title).getByRole("img", { name: "Note" });
const checkbox = (page: Page, title: string) => taskRow(page, title).getByRole("checkbox");
/** The open count of the Inbox row ("2 open"; nothing at 0). */
const openCount = (page: Page) => listRow(page, "Inbox").locator(".count");

/** Selects a sidebar row by a press on its left padding (opens nothing). */
async function selectRow(page: Page, title: string): Promise<void> {
  await blur(page);
  await taskRow(page, title).first().click({ position: { x: 3, y: 8 } });
}

/** ⌘K, a query, Enter: the first option runs. */
async function runFromPalette(page: Page, query: string): Promise<void> {
  await page.keyboard.press(`${await modKey(page)}+k`);
  await expect(palette(page)).toBeVisible();
  await expect(field(page)).toBeFocused();
  await field(page).fill(query);
  await expect(palette(page).getByRole("option", { name: new RegExp(`^${query}`, "i") }).first()).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  await expect(palette(page)).toHaveCount(0);
}

test("a sidebar task converted to a note by ⌘K shows the mark in the checkbox's place and leaves the count; ⌘Z restores it", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Alpha", "Beta"]);
  await expect(openCount(page)).toHaveText(/^2/);
  await expect(checkbox(page, "Alpha")).toBeVisible();

  await selectRow(page, "Alpha");
  await runFromPalette(page, "Convert to note");
  // The mark changes in place: no notice, no checkbox, the count counts tasks only.
  await expect(mark(page, "Alpha")).toBeVisible();
  await expect(checkbox(page, "Alpha")).toHaveCount(0);
  await expect(checkbox(page, "Beta")).toBeVisible();
  await expect(openCount(page)).toHaveText(/^1/);
  await expect(notice(page, "Converted to a note")).toHaveCount(0);

  await undo(page);
  await expect(checkbox(page, "Alpha")).toBeVisible();
  await expect(mark(page, "Alpha")).toHaveCount(0);
  await expect(openCount(page)).toHaveText(/^2/);
  await page.context().close();
});

test("a scheduled repeating task converted from its card's compact editor: the editor closes, the card and its occurrences leave, the notice shows, Undo brings them back", async ({ browser }) => {
  const { page, workspaceId } = await signedInPage(browser);
  const today = await todayIso(page);
  await createSeries(page, workspaceId, "Standup", { from: today, rrule: "FREQ=DAILY", timed: { minute: 600, dur: 30 } });
  await calendar(page).locator(".ribbon").evaluate((el) => (el.scrollTop = 540)); // 10:00 on screen whatever the time now
  await expect(card(page, "Standup").first()).toBeVisible();
  await expect.poll(() => card(page, "Standup").count()).toBeGreaterThan(1); // the series' occurrences

  await card(page, "Standup").first().getByRole("button", { name: /^Standup/ }).click();
  const editor = compactEditor(page);
  await expect(editor.getByRole("textbox", { name: "Task title" })).toHaveValue("Standup");
  await editor.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Convert to note" }).click();

  await expect(editor).toHaveCount(0);
  await expect(card(page, "Standup")).toHaveCount(0);
  await expect(notice(page, "Converted to a note")).toBeVisible();
  // The note now shows in the Inbox (the sidebar hides scheduled tasks, not notes).
  await expect(mark(page, "Standup")).toBeVisible();

  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => card(page, "Standup").count()).toBeGreaterThan(1);
  await expect(mark(page, "Standup")).toHaveCount(0);
  await page.context().close();
});

test("a note survives a reload and appears on a second device signed into the same account", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Gamma"]);
  await selectRow(page, "Gamma");
  await runFromPalette(page, "Convert to note");
  await expect(mark(page, "Gamma")).toBeVisible();

  // After a reload the engine bootstraps from the server (or replays its queue): the note is still a note.
  await expect(async () => {
    await page.reload();
    await expect(sidebar(page).getByRole("status")).toHaveCount(0);
    await expect(mark(page, "Gamma")).toBeVisible({ timeout: 2000 });
  }).toPass({ timeout: 20_000 });
  await expect(checkbox(page, "Gamma")).toHaveCount(0);

  const context = await browser.newContext({ baseURL: AUTH_ORIGIN });
  await context.addCookies(await page.context().cookies());
  const other = await context.newPage();
  await other.goto("/app/");
  await expect(sidebar(other).getByRole("status")).toHaveCount(0);
  await expect(mark(other, "Gamma")).toBeVisible();
  await expect(checkbox(other, "Gamma")).toHaveCount(0);
  await context.close();
  await page.context().close();
});
