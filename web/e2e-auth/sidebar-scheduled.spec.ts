import { expect, test, type Page } from "@playwright/test";
import {
  createAllDayTask,
  createTasksIn,
  modKey,
  openEditor,
  outline,
  scheduleChip,
  setSchedule,
  showScheduledTasks,
  signedInPage,
  taskRow,
  todayIso,
} from "./session";

// "Hide scheduled tasks" (default on): the sidebar lists only the tasks without a time on the
// calendar; a command in the ⋯ menu (and ⌘K) shows every task. Per device, so it persists across a
// reload. Against the real stack.

test("a task with a schedule is not in the sidebar by default; the ⋯ menu shows it, and the choice survives a reload", async ({ browser }) => {
  const { page, workspaceId } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Open task"]);
  await createAllDayTask(page, workspaceId, "On the calendar", await todayIso(page));
  await expect(taskRow(page, "Open task")).toBeVisible();
  await expect(taskRow(page, "On the calendar")).toHaveCount(0);
  await expect.poll(() => outline(page)).toEqual(["Inbox", "• Open task", "New list"]);

  await showScheduledTasks(page);
  await expect(taskRow(page, "On the calendar")).toBeVisible();
  await page.reload();
  await expect(page.locator("[data-testid=shell]")).toBeVisible();
  await expect(taskRow(page, "On the calendar")).toBeVisible(); // stored on this device

  // The menu item now offers the opposite.
  await showScheduledTasks(page, false);
  await expect(taskRow(page, "On the calendar")).toHaveCount(0);
  await page.reload();
  await expect(page.locator("[data-testid=shell]")).toBeVisible();
  await expect(taskRow(page, "Open task")).toBeVisible();
  await expect(taskRow(page, "On the calendar")).toHaveCount(0);
  await page.context().close();
});

test("scheduling a task from its editor takes its row out of the sidebar, the editor stays; clearing the date brings it back", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Gift", "Other"]);
  const editor = await openEditor(page, "Gift");
  await setSchedule(page, editor, { preset: "Today" });
  await expect(taskRow(page, "Gift")).toHaveCount(0);
  await expect(taskRow(page, "Other")).toBeVisible();
  await expect(editor).toBeVisible(); // its anchor row is gone: the popover holds its place
  await expect(scheduleChip(editor)).not.toHaveAccessibleName("Schedule: No date");

  await setSchedule(page, editor, { preset: "Clear" });
  await expect(scheduleChip(editor)).toHaveAccessibleName("Schedule: No date");
  await expect(taskRow(page, "Gift")).toBeVisible();
  await page.context().close();
});

const palette = (page: Page) => page.locator('[data-overlay="palette"]');
const field = (page: Page) => page.getByRole("combobox", { name: "Search or run a command" });

async function findInPalette(page: Page, text: string): Promise<void> {
  await page.keyboard.press(`${await modKey(page)}+k`);
  await expect(palette(page)).toBeVisible();
  await field(page).fill(text);
}

test("the command is in ⌘K with a title that flips, and a scheduled task shows while the filter is off", async ({ browser }) => {
  const { page, workspaceId } = await signedInPage(browser);
  await createAllDayTask(page, workspaceId, "Dated", await todayIso(page));
  await expect(taskRow(page, "Dated")).toHaveCount(0);

  await findInPalette(page, "scheduled tasks");
  await expect(palette(page).getByRole("option", { name: "Hide scheduled tasks" })).toHaveCount(0);
  await palette(page).getByRole("option", { name: "Show scheduled tasks" }).click();
  await expect(palette(page)).toHaveCount(0);
  await expect(taskRow(page, "Dated")).toBeVisible();

  await findInPalette(page, "scheduled tasks");
  await expect(palette(page).getByRole("option", { name: "Hide scheduled tasks" })).toBeVisible();
  await expect(palette(page).getByRole("option", { name: "Show scheduled tasks" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.context().close();
});
