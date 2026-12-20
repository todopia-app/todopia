import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { bar, blur, cardOn, listRow, modKey, openTrash, ribbon, sidebar, signedInPage, todayIso, trashPanel } from "./session";

// The TickTick import through the real app and server (spec 2026-11-22-ticktick-import §12): ⌘K "Import from
// TickTick or Todoist…" opens Settings → Import, a synthetic backup (`fixtures/ticktick-small.csv`, 30 rows) is chosen, the
// preview counts it, Import fills the planner (a folder with two lists, a timed task on its day in the calendar, an old
// done task found by search, a won't-do task with its ✕), the same file again has nothing new, and Undo import deletes
// for good what the run made, with nothing in the Trash. The browser tests of `ImportSection` cover the section's
// states and errors; the Go tests the reader, the planner and the runner.

// The fixture's timed task sits on "today" in the browser's zone (its row says UTC and the context is UTC): the
// placeholder is the day the test runs.
const TODAY = "{{TODAY}}";

const settings = (page: Page) => page.getByRole("dialog", { name: "Settings" });
const fileInput = (page: Page) => settings(page).locator('input[type="file"]');
const field = (page: Page) => sidebar(page).getByRole("searchbox", { name: "Search tasks" });
const results = (page: Page) => sidebar(page).getByRole("list", { name: "Search results" });
const resultTask = (page: Page, title: string) =>
  results(page)
    .locator("[data-task-id]")
    .filter({ has: page.getByRole("button", { name: title, exact: true }) });

/** The fixture as a file chooser takes it, its placeholder replaced by `today`. */
const backup = (today: string) => ({ name: "TickTick-backup.csv", mimeType: "text/csv", buffer: Buffer.from(readFileSync(new URL("./fixtures/ticktick-small.csv", import.meta.url), "utf8").replaceAll(TODAY, today)) });

test("⌘K Import from TickTick or Todoist…: choose a backup, preview, import, report; the planner is filled; the same file has nothing new; Undo import removes it all", async ({ browser }) => {
  const { page } = await signedInPage(browser, { context: { timezoneId: "UTC" } });
  const today = await todayIso(page);
  await blur(page);

  // ⌘K opens the section.
  await page.keyboard.press(`${await modKey(page)}+k`);
  const palette = page.locator('[data-overlay="palette"]');
  await expect(palette).toBeVisible();
  await page.getByRole("combobox", { name: "Search or run a command" }).fill("Import from TickTick");
  await palette.getByRole("option", { name: "Import from TickTick or Todoist…" }).click();
  await expect(settings(page)).toBeVisible();
  await expect(settings(page).getByText("Settings → Backup → Generate backup.")).toBeVisible();

  // The preview counts the file and writes nothing.
  await fileInput(page).setInputFiles(backup(today));
  await expect(settings(page).getByRole("heading", { name: "Preview" })).toBeVisible();
  const preview = settings(page).getByRole("group", { name: "Preview" });
  await expect(preview).toContainText("Tasks");
  await expect(preview).toContainText("15 open · 10 done · 3 won't do · 2 notes");
  await expect(preview).toContainText("New lists");
  await expect(preview).toContainText("Home, Home › Chores, Home › Garden, Work");
  await expect(preview).toContainText("Done tasks older than 90 days go to the archive");
  await expect(listRow(page, "Work")).toHaveCount(0);

  // Import, then the report.
  await preview.getByRole("button", { name: "Import", exact: true }).click();
  await expect(settings(page).getByRole("heading", { name: "Imported" })).toBeVisible();
  await expect(settings(page).getByRole("group", { name: "Imported" })).toContainText("Rows in the file");
  await expect(settings(page).getByText(/· 32 tasks$/).first()).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(settings(page)).toHaveCount(0);

  // The planner: the folder and its lists, the timed task on its day, an old done task by search, the won't-do ✕.
  await expect(listRow(page, "Home")).toBeVisible();
  await expect(listRow(page, "Work")).toBeVisible();
  await expect(listRow(page, "Chores")).toBeVisible();
  await expect(listRow(page, "Garden")).toBeVisible();
  await ribbon(page).evaluate((el) => (el.scrollTop = 540)); // 10:00 on screen whatever the time now
  await expect(cardOn(page, today, "Dentist call")).toBeVisible();

  // The import triggered a re-bootstrap and a fresh archive pull; wait until the archive is indexed
  // before searching for archived tasks (SearchResults does not re-run an already-answered query).
  await field(page).fill("zzzqqq");
  await expect(sidebar(page).getByRole("status").filter({ hasText: "No tasks match" })).toBeVisible();
  await expect(sidebar(page).getByText("Older tasks are still loading")).toHaveCount(0, { timeout: 30_000 });
  await field(page).fill("");
  await expect(results(page)).toHaveCount(0);

  await field(page).fill("Old filing");
  await expect(resultTask(page, "Old filing")).toContainText(/Done \d{1,2} \w{3} 2026/, { timeout: 30_000 });
  await field(page).fill("Skip the gym");
  await expect(resultTask(page, "Skip the gym").getByRole("checkbox", { name: "Reopen Skip the gym", exact: true })).toHaveAttribute("data-mark", "cross", { timeout: 30_000 });
  await field(page).fill("");
  await expect(results(page)).toHaveCount(0);

  // The same file again: nothing new.
  await accountSettings(page);
  await fileInput(page).setInputFiles(backup(today));
  await expect(settings(page).getByRole("alert")).toHaveText("Nothing new since your last import.");
  await expect(settings(page).getByRole("group", { name: "Preview" }).getByRole("button", { name: "Import", exact: true })).toBeDisabled();

  // Undo import: asks first, then deletes for good.
  await settings(page).getByRole("button", { name: /^Undo import/ }).click();
  const confirm = page.getByRole("dialog", { name: "Delete what this import created?" });
  await expect(confirm).toContainText("Delete what this import created? 32 tasks, 4 lists and 2 tags will be deleted for good. Tasks you added to them since are kept.");
  await confirm.getByRole("button", { name: "Delete for good" }).click();
  await expect(settings(page).getByText("Undone")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(settings(page)).toHaveCount(0);
  await expect(listRow(page, "Home")).toHaveCount(0);
  await expect(listRow(page, "Work")).toHaveCount(0);
  await expect(listRow(page, "Chores")).toHaveCount(0);
  await expect(listRow(page, "Garden")).toHaveCount(0);
  await expect(cardOn(page, today, "Dentist call")).toHaveCount(0);
  await field(page).fill("Old filing");
  await expect(sidebar(page).getByText("Older tasks are still loading")).toHaveCount(0, { timeout: 30_000 }); // the archive is settled
  await expect(sidebar(page).getByRole("status").filter({ hasText: "No tasks match" })).toBeVisible();
  await field(page).fill("");
  await blur(page);
  await openTrash(page);
  await expect(trashPanel(page).getByText("Trash is empty")).toBeVisible();
  await page.context().close();
});

// The Todoist import (spec 2026-12-20-todoist-import §11): the same screen on Todoist, two projects' CSVs at once (what a
// free account has), a date and a repeat read, a repeat that cannot be read kept as text, and the same files again.
const TODOIST_HEADER = "TYPE,CONTENT,DESCRIPTION,PRIORITY,INDENT,AUTHOR,RESPONSIBLE,DATE,DATE_LANG,TIMEZONE";
const todoistProject = (name: string, ...rows: string[]) => ({ name: `${name}.csv`, mimeType: "text/csv", buffer: Buffer.from([TODOIST_HEADER, ...rows].join("\n")) });

test("Settings → Import → Todoist: choose two projects, preview, import; the planner is filled; the same files have nothing new", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  const today = await todayIso(page);
  const files = [
    todoistProject("Inbox", `task,Dentist call @health,,1,1,,,${today}T10:00:00,en,UTC`),
    todoistProject("Work", "task,Write the report,,4,1,,,every 2 weeks,en,UTC", "task,Collect numbers,,4,2,,,,,", "section,Later,,,,,,,,", "task,Plan the offsite,,4,1,,,,,"),
  ];
  await accountSettings(page);
  await settings(page).getByRole("radio", { name: "Todoist" }).click();
  await expect(settings(page).getByText("Settings → Backups → download the latest one.")).toBeVisible();
  await fileInput(page).setInputFiles(files);
  const preview = settings(page).getByRole("group", { name: "Preview" });
  await expect(preview).toContainText("4 open");
  await expect(preview).toContainText("Work, Work › Later");
  await expect(preview).toContainText("1 repeat whose next date the file does not say, kept as text in the description");
  await preview.getByRole("button", { name: "Import", exact: true }).click();
  await expect(settings(page).getByRole("heading", { name: "Imported" })).toBeVisible();
  await expect(settings(page).getByText(/· Todoist · 4 tasks$/).first()).toBeVisible();
  await fileInput(page).setInputFiles(files);
  await expect(settings(page).getByRole("alert")).toHaveText("Nothing new since your last import.");
  await page.keyboard.press("Escape");
  await expect(settings(page)).toHaveCount(0);
  await expect(listRow(page, "Work")).toBeVisible();
  await expect(listRow(page, "Later")).toBeVisible();
  await ribbon(page).evaluate((el) => (el.scrollTop = 540)); // 10:00 on screen whatever the time now
  await expect(cardOn(page, today, "Dentist call")).toBeVisible();
  await page.context().close();
});

// The Microsoft To Do import (spec 2026-12-20-microsoft-todo-import §6, §8): the browser leaves for Microsoft's page (the suite's
// fake), says no once, then yes; the server reads the account and the same screen goes on with the preview.
test("Settings → Import → Microsoft To Do: sign in, preview, import, undo; a refusal says so", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  const choice = settings(page).getByRole("radio", { name: "Microsoft To Do" });
  const signIn = settings(page).getByRole("button", { name: "Sign in with Microsoft" });
  await accountSettings(page);
  await choice.click();
  await expect(settings(page).getByText("With a work or school account, your administrator may have to allow todopia first.")).toBeVisible();

  await signIn.click();
  await expect(page.getByText("Tasks.Read")).toBeVisible(); // the one permission asked for
  await page.getByRole("link", { name: "Cancel" }).click();
  await expect(settings(page).getByRole("alert")).toHaveText("You did not allow todopia to read your tasks, so nothing was read.");
  expect(new URL(page.url()).hash).toBe("");

  await signIn.click();
  await page.getByRole("link", { name: "Accept" }).click();
  const preview = settings(page).getByRole("group", { name: "Preview" });
  await expect(preview).toContainText("3 open · 1 done");
  await expect(preview).toContainText("2 (of them 2 steps)");
  await expect(preview).toContainText("Home repairs");
  await expect(preview).toContainText("1 task with files, which stay in Microsoft To Do");
  await expect(preview).toContainText("1 list of flagged emails (not read: they stay in Outlook)");
  await page.reload(); // what was read waits on the server, for whoever opens Import again
  await settings(page).getByRole("navigation").getByRole("button", { name: "Import", exact: true }).click();
  await expect(preview).toContainText("3 open · 1 done");

  await preview.getByRole("button", { name: "Import", exact: true }).click();
  await expect(settings(page).getByRole("heading", { name: "Imported" })).toBeVisible();
  await expect(settings(page).getByText(/· Microsoft To Do · 6 tasks$/).first()).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(settings(page)).toHaveCount(0);
  await expect(listRow(page, "Home repairs")).toBeVisible();
  await expect(bar(page, "Renew the passport")).toBeVisible();

  await accountSettings(page);
  await settings(page).getByRole("button", { name: /^Undo import/ }).click();
  await page.getByRole("dialog", { name: "Delete what this import created?" }).getByRole("button", { name: "Delete for good" }).click();
  await expect(settings(page).getByText("Undone")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(listRow(page, "Home repairs")).toHaveCount(0);
  await page.context().close();
});

/** Settings → Import again, through the palette command like the first time. */
async function accountSettings(page: Page): Promise<void> {
  await blur(page);
  await page.keyboard.press(`${await modKey(page)}+k`);
  await page.getByRole("combobox", { name: "Search or run a command" }).fill("Import from TickTick");
  await page.locator('[data-overlay="palette"]').getByRole("option", { name: "Import from TickTick or Todoist…" }).click();
  await expect(settings(page).getByText("Settings → Backup → Generate backup.")).toBeVisible();
}
