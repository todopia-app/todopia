import { expect, test, type Page } from "@playwright/test";
import { blur, calendar, card, compactEditor, createTasksIn, createTimedTasks, listRow, signedInPage, sidebar, taskRow, todayIso, undo } from "./session";
import { AUTH_ORIGIN } from "./stack";

// Won't do through the real app and server (spec 2026-11-22-wont-do §5, §7): `shift+x` on a selected sidebar task
// closes it with the ✕, it leaves the list's count for "Completed (N)", and ⌘Z restores it; a timed card marked from its
// compact editor's ⋯ stays on its day with the won't-do look (its state attribute and the `--wont-do-*` tokens, never a
// literal) and leaves the day ring's total, and a click on its ✕ reopens it; a won't-do task survives a reload and
// reaches a second device. The browser tests of `ui/Checkbox`, `widgets/TaskRow`, `widgets/TaskEditor`, the calendar,
// the search results, the palette and the trash cover the other surfaces.

/** The open count of the Inbox row ("2 open"; nothing at 0). */
const openCount = (page: Page) => listRow(page, "Inbox").locator(".count");
const completedToggle = (page: Page) => sidebar(page).getByRole("button", { name: /^Completed \(\d+\)$/ });
const reopenBox = (page: Page, title: string) => sidebar(page).getByRole("checkbox", { name: `Reopen ${title}`, exact: true });

/** Selects a sidebar row by a press on its left padding (opens nothing). */
async function selectRow(page: Page, title: string): Promise<void> {
  await blur(page);
  await taskRow(page, title).first().click({ position: { x: 3, y: 8 } });
}

/** Opens the "Completed (N)" block when it is closed. */
async function openCompleted(page: Page): Promise<void> {
  const toggle = completedToggle(page);
  if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
}

test("shift+x on a selected sidebar task: the ✕, the count drops, the row joins Completed (N + 1); ⌘Z restores it", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Alpha", "Beta", "Gamma"]);
  await page.getByRole("checkbox", { name: "Complete Gamma" }).click();
  await expect(completedToggle(page)).toHaveText("Completed (1)");
  await expect(openCount(page)).toHaveText(/^2/);

  await selectRow(page, "Alpha");
  await page.keyboard.press("Shift+X");
  await expect(openCount(page)).toHaveText(/^1/);
  await expect(completedToggle(page)).toHaveText("Completed (2)");
  await openCompleted(page);
  await expect(reopenBox(page, "Alpha")).toBeChecked();
  await expect(reopenBox(page, "Alpha")).toHaveAttribute("data-mark", "cross");
  await expect(page.getByRole("checkbox", { name: "Mark Gamma as not done" })).toHaveAttribute("data-mark", "check");

  await undo(page);
  await expect(page.getByRole("checkbox", { name: "Complete Alpha" })).not.toBeChecked();
  await expect(reopenBox(page, "Alpha")).toHaveCount(0);
  await expect(openCount(page)).toHaveText(/^2/);
  await expect(completedToggle(page)).toHaveText("Completed (1)");
  await page.context().close();
});

test("a timed card marked won't do from its compact editor's ⋯ stays on its day with the won't-do look and leaves the day ring's total; a click on its ✕ reopens it", async ({ browser }) => {
  const { page, workspaceId } = await signedInPage(browser);
  const today = await todayIso(page);
  await createTimedTasks(page, workspaceId, [{ date: today, minute: 600, dur: 60 }, { date: today, minute: 720, dur: 60 }], "Call");
  const title = `Call ${today} #1`;
  await calendar(page).locator(".ribbon").evaluate((el) => (el.scrollTop = 540)); // 10:00 on screen whatever the time now
  const c = card(page, title);
  await expect(c).toBeVisible();
  const ring = calendar(page).locator(`.date-cell[data-date="${today}"] .day-progress`);
  await expect(ring).toHaveAttribute("aria-label", "0 of 2 tasks done");

  await c.getByRole("button", { name: new RegExp(`^${title}`) }).click();
  const editor = compactEditor(page);
  await expect(editor.getByRole("textbox", { name: "Task title" })).toHaveValue(title);
  await editor.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Won't do", exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(editor).toHaveCount(0);

  // On its day, with the state attribute, the ✕ and the token look (never a literal).
  await expect(c).toHaveAttribute("data-wont-do", "");
  const box = c.getByRole("checkbox", { name: `Reopen ${title}`, exact: true });
  await expect(box).toBeChecked();
  await expect(box).toHaveAttribute("data-mark", "cross");
  const opacity = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--wont-do-opacity").trim());
  expect(opacity).not.toBe("");
  await expect.poll(() => c.evaluate((el) => Number(getComputedStyle(el).opacity))).toBe(Number(opacity)); // the build may write ".4"
  await expect(ring).toHaveAttribute("aria-label", "0 of 1 tasks done");

  await box.click();
  await expect(c).not.toHaveAttribute("data-wont-do");
  await expect(c.getByRole("checkbox", { name: `Complete ${title}`, exact: true })).not.toBeChecked();
  await expect(ring).toHaveAttribute("aria-label", "0 of 2 tasks done");
  await page.context().close();
});

test("a won't-do task survives a reload and shows on a second page signed into the same account", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Delta"]);
  await selectRow(page, "Delta");
  await page.keyboard.press("Shift+X");
  await expect(completedToggle(page)).toHaveText("Completed (1)");

  // After a reload the engine bootstraps from the server (or replays its queue): still won't do.
  await expect(async () => {
    await page.reload();
    await expect(sidebar(page).getByRole("status")).toHaveCount(0);
    await expect(completedToggle(page)).toHaveText("Completed (1)", { timeout: 2000 });
  }).toPass({ timeout: 20_000 });
  await openCompleted(page);
  await expect(reopenBox(page, "Delta")).toHaveAttribute("data-mark", "cross");

  const context = await browser.newContext({ baseURL: AUTH_ORIGIN });
  await context.addCookies(await page.context().cookies());
  const other = await context.newPage();
  await other.goto("/app/");
  await expect(sidebar(other).getByRole("status")).toHaveCount(0);
  await expect(completedToggle(other)).toHaveText("Completed (1)");
  await openCompleted(other);
  await expect(reopenBox(other, "Delta")).toBeChecked();
  await expect(reopenBox(other, "Delta")).toHaveAttribute("data-mark", "cross");
  await context.close();
  await page.context().close();
});
