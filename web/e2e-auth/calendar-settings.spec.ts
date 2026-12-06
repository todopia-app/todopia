import { expect, test, type Page } from "@playwright/test";
import { calendar, createTasksIn, isoWeekday, leftDate, openSettings, sidebar, signedInPage, taskRow, undo } from "./session";

// The week start preference and the calendar (spec M3a §6.2, §6.6, §10.1, ADR 0011): the setting
// re-aligns Week, reaches a second browser context of the same user through sync, and ⌘Z afterwards
// undoes the user's last task change, not the preference.

async function setWeekStart(page: Page, day: "Monday" | "Sunday"): Promise<void> {
  await page.getByRole("button", { name: /^Week starts on / }).click();
  await page.getByRole("menuitemradio", { name: `Week starts on ${day}` }).click();
  await expect(page.getByRole("button", { name: `Week starts on ${day}` })).toBeVisible();
}

const leftWeekday = async (page: Page) => {
  const left = await leftDate(page);
  return left === undefined ? undefined : isoWeekday(left);
};

test("week start in settings re-aligns Week, reaches a second browser context and is not undone by ⌘Z", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  // A second device of the same user, on the calendar (Week) the whole time.
  const other = await browser.newContext({ baseURL: page.url() });
  await other.addCookies(await page.context().cookies());
  const second = await other.newPage();
  await second.goto("/app/");
  await expect(calendar(second)).toBeVisible();

  // The last task change before the preference: ⌘Z must reach it.
  await createTasksIn(page, "Inbox", ["Gift"]);
  await expect(taskRow(page, "Gift")).toBeVisible();

  await openSettings(page, "Calendar");
  await setWeekStart(page, "Monday");
  await expect.poll(() => leftWeekday(second), { timeout: 10_000 }).toBe(1);
  await setWeekStart(page, "Sunday");
  await expect.poll(() => leftWeekday(second), { timeout: 10_000 }).toBe(7);

  await page.getByRole("button", { name: "Close" }).click();
  await expect(calendar(page)).toBeVisible();
  await expect.poll(() => leftWeekday(page)).toBe(7);

  // ⌘Z undoes the task, not the week start.
  await undo(page);
  await expect(sidebar(page).getByRole("button", { name: "Gift", exact: true })).toHaveCount(0);
  await expect.poll(() => leftWeekday(page)).toBe(7);
  await openSettings(page, "Calendar");
  await expect(page.getByRole("button", { name: "Week starts on Sunday" })).toBeVisible();
  await expect.poll(() => leftWeekday(second)).toBe(7);
  await other.close();
  await page.context().close();
});
