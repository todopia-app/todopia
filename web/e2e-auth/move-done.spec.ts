import { expect, test } from "@playwright/test";
import { calendar, createTasksIn, modKey, sidebar, signedInPage } from "./session";

// Completed tasks move to today (owner 2026-12-11, `settings.moveDoneToToday`): a real new user's default, so these
// accounts opt in (`moveDone`; the other suites keep dates). Completing an undated task in the lists dates it today: it
// shows on today's calendar; with the setting off a completion leaves the date as it is.

test("completing an undated task in the lists puts it on today's calendar; with the setting off it stays undated", async ({ browser }) => {
  const { page } = await signedInPage(browser, { moveDone: true });
  await createTasksIn(page, "Inbox", ["Walk", "Read"]);
  await expect(calendar(page).getByRole("checkbox", { name: /Walk/ })).toHaveCount(0);

  await sidebar(page).getByRole("checkbox", { name: "Complete Walk" }).click();
  const walk = calendar(page).getByRole("checkbox", { name: "Mark Walk as not done" });
  await expect(walk).toBeChecked();
  // The bar's button is named with its day: today's ("Walk, Fri 11 Dec").
  const today = await page.evaluate(() => {
    const d = new Date();
    return `${d.toLocaleDateString("en-GB", { weekday: "short" })} ${d.getDate()} ${d.toLocaleDateString("en-GB", { month: "short" })}`;
  });
  await expect(calendar(page).getByRole("button", { name: `Walk, ${today}` })).toBeVisible();

  // The setting off (⌘K): the next completion keeps the task undated, off the calendar.
  const mod = await modKey(page);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press(`${mod}+k`);
  await page.getByRole("combobox", { name: "Search or run a command" }).fill("Move completed tasks to today: off");
  await page.keyboard.press("Enter");
  await sidebar(page).getByRole("checkbox", { name: "Complete Read" }).click();
  await expect(sidebar(page).getByRole("checkbox", { name: "Mark Read as not done" })).toBeChecked();
  await expect(calendar(page).getByRole("checkbox", { name: /Read/ })).toHaveCount(0);
  await page.context().close();
});
