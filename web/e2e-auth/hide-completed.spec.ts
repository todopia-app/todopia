import { expect, test, type Page } from "@playwright/test";
import { blur, createTasksIn, modKey, sidebar, signedInPage, taskRow, toggleCompletedTasks } from "./session";

// Hide completed tasks (owner polish round 2): a synced preference toggled from the sidebar's ⋯ menu
// and ⌘K removes every list's "Completed" block. Search still finds completed tasks, and the choice
// survives a reload because it lives in the user's settings row. A new user starts with it on; the
// suites' `signedInPage` turns it off unless asked for the real default (`completed: "default"`).

const completedToggle = (page: Page) => sidebar(page).getByRole("button", { name: /^Completed \(/ });
const searchField = (page: Page) => sidebar(page).getByRole("searchbox", { name: "Search tasks" });
const results = (page: Page) => sidebar(page).getByRole("list", { name: "Search results" });
const palette = (page: Page) => page.locator('[data-overlay="palette"]');
const paletteField = (page: Page) => page.getByRole("combobox", { name: "Search or run a command" });

test("the ⋯ menu hides and shows every Completed block; search still finds them; a reload keeps it", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["buy milk", "call mom"]);
  await taskRow(page, "buy milk").getByRole("checkbox", { name: "Complete buy milk" }).click();
  await expect(completedToggle(page)).toHaveText(/Completed \(1\)/);

  await toggleCompletedTasks(page, false);
  await expect(completedToggle(page)).toHaveCount(0);
  await expect(taskRow(page, "call mom")).toBeVisible();

  // Search is how old work is found: the completed task is still a result.
  await searchField(page).fill("milk");
  await expect(results(page).getByRole("button", { name: "buy milk", exact: true })).toBeVisible();
  await searchField(page).fill("");
  await expect(results(page)).toHaveCount(0);
  await expect(completedToggle(page)).toHaveCount(0);

  // Synced: a reload reads it back from the settings row.
  await page.reload();
  await expect(taskRow(page, "call mom")).toBeVisible();
  await expect(completedToggle(page)).toHaveCount(0);

  await toggleCompletedTasks(page, true);
  await expect(completedToggle(page)).toHaveText(/Completed \(1\)/);
});

test("⌘K runs the same toggle, titled by what it will do", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["water plants"]);
  await taskRow(page, "water plants").getByRole("checkbox", { name: "Complete water plants" }).click();
  await expect(completedToggle(page)).toHaveText(/Completed \(1\)/);
  await blur(page);

  await page.keyboard.press(`${await modKey(page)}+k`);
  await paletteField(page).fill("hide completed");
  await expect(palette(page).getByRole("option", { name: /^Hide completed tasks/ })).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  await expect(completedToggle(page)).toHaveCount(0);

  await page.keyboard.press(`${await modKey(page)}+k`);
  await paletteField(page).fill("show completed");
  await expect(palette(page).getByRole("option", { name: /^Show completed tasks/ })).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  await expect(completedToggle(page)).toHaveText(/Completed \(1\)/);
});

test("a new user starts with completed tasks hidden; ⌘K and the ⋯ menu bring them back", async ({ browser }) => {
  const { page } = await signedInPage(browser, { completed: "default" });
  await createTasksIn(page, "Inbox", ["feed cat", "pay rent"]);
  await taskRow(page, "feed cat").getByRole("checkbox", { name: "Complete feed cat" }).click();
  await expect(taskRow(page, "feed cat")).toHaveCount(0);
  await expect(taskRow(page, "pay rent")).toBeVisible();
  await expect(completedToggle(page)).toHaveCount(0);
  await blur(page);

  // ⌘K offers the way back, titled by what it will do.
  await page.keyboard.press(`${await modKey(page)}+k`);
  await paletteField(page).fill("completed tasks");
  await expect(palette(page).getByRole("option", { name: /^Show completed tasks/ })).toBeVisible();
  await expect(palette(page).getByRole("option", { name: /^Hide completed tasks/ })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(palette(page)).toHaveCount(0);

  // So does the ⋯ menu.
  await toggleCompletedTasks(page, true);
  await expect(completedToggle(page)).toHaveText(/Completed \(1\)/);
});
