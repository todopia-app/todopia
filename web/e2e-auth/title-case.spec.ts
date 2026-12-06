import { expect, test, type Locator, type Page } from "@playwright/test";
import { blur, calendar, card, compactEditor, createTasksIn, openEditor, openNewTask, setSchedule, showScheduledTasks, sidebar, signedInPage, openSettings } from "./session";

// The Title case preference (a synced user setting, ADR 0011): a switch in the settings screen turns
// every displayed task title into Title Case with CSS only. The stored title is never rewritten, the
// setting survives a reload, and the editor's title field shows what is displayed.

const TITLE = "write the report";

async function setTitleCase(page: Page, on: boolean): Promise<void> {
  await openSettings(page, "Tasks");
  const toggle = page.getByRole("switch", { name: /Title case/ });
  await expect(toggle).toBeEnabled();
  if (on) await toggle.check();
  else await toggle.uncheck();
  await expect(toggle).toBeChecked({ checked: on });
  await page.getByRole("button", { name: "Close" }).click();
  await expect(calendar(page)).toBeVisible();
}

/** What the user reads: `innerText` applies `text-transform`, `textContent` does not. */
const shown = (l: Locator) => l.evaluate((el) => (el as HTMLElement).innerText);
const transform = (l: Locator) => l.evaluate((el) => getComputedStyle(el).textTransform);

test("Title case capitalizes every displayed task title, never the stored one", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", [TITLE]);
  const editor = await openEditor(page, TITLE);
  await setSchedule(page, editor, { preset: "Today", allDay: false, start: "10:00", end: "11:00" });
  await page.keyboard.press("Escape");
  await expect(compactEditor(page)).toHaveCount(0);
  // The task is scheduled now: the sidebar hides it unless asked to show scheduled tasks.
  await showScheduledTasks(page);

  const rowTitle = sidebar(page).locator("[data-task-title]", { hasText: TITLE });
  const cardTitle = card(page, TITLE).locator("[data-task-title]");
  await expect(cardTitle).toBeVisible();
  expect(await transform(rowTitle)).toBe("none");
  expect(await shown(rowTitle)).toBe(TITLE);

  await setTitleCase(page, true);
  await expect(rowTitle).toHaveCSS("text-transform", "capitalize");
  expect(await shown(rowTitle)).toBe("Write The Report");
  expect(await shown(cardTitle)).toBe("Write The Report");

  // The editor's field is capitalized too, and still holds the stored text.
  await rowTitle.click();
  const field = compactEditor(page).getByRole("textbox", { name: "Task title" });
  await expect(field).toHaveValue(TITLE);
  await expect(field).toHaveCSS("text-transform", "capitalize");
  await page.keyboard.press("Escape");
  await expect(compactEditor(page)).toHaveCount(0);

  // The sidebar's new-task field: what is typed is displayed capitalized, its placeholder is not a title.
  await blur(page);
  const input = await openNewTask(page);
  await expect(input).toHaveCSS("text-transform", "capitalize");
  const placeholder = await input.evaluate((el) => getComputedStyle(el, "::placeholder").textTransform);
  expect(placeholder).toBe("none");
  await input.press("Escape");

  // It is a synced preference: a reload keeps it.
  await page.reload();
  await expect(cardTitle).toBeVisible();
  await expect(rowTitle).toHaveCSS("text-transform", "capitalize");

  await setTitleCase(page, false);
  await expect(rowTitle).toHaveCSS("text-transform", "none");
  expect(await shown(cardTitle)).toBe(TITLE);
  await page.context().close();
});
