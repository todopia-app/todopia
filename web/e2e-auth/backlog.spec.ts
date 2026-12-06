import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  addDays,
  taskRow,
  taskTree,
  backlogPanel,
  backlogRow,
  backlogRows,
  bar,
  blur,
  card,
  compactEditor,
  createList,
  createTasksIn,
  dayColumn,
  frame,
  groupBy,
  leftDate,
  modKey,
  openBacklog,
  openEditor,
  outline,
  trashPanel,
  pressKeys,
  ribbon,
  scheduleChip,
  seededTag,
  seededTitle,
  seedTasks,
  setSchedule,
  sidebar,
  signedInPage,
  startDrag,
  undo,
} from "./session";

// The backlog in the real app (M5a spec §6, §11.1): `b` moves a task and its open subtasks out of the lists
// and the calendar, `g b` shows them in the sidebar's backlog mode (grouped like the lists, with the
// selection, the add rows, the editor and the drag onto the calendar), one `⌘Z` undoes the move, the
// search marks backlog hits, and `Esc` / × close the panel. Runs in Chromium (`auth`) and WebKit
// (`auth-webkit`). Every test starts from its own `signedInPage` (a fresh user).

const field = (page: Page) => sidebar(page).getByRole("searchbox", { name: "Search tasks" });
const backlogField = (page: Page) => backlogPanel(page).getByRole("searchbox", { name: "Search tasks" });
const results = (page: Page) => page.getByRole("list", { name: "Search results" });
const draft = (page: Page) => backlogPanel(page).getByRole("textbox", { name: "New task" });
const more = (page: Page) => page.locator("aside[data-surface=sidebar]").getByRole("button", { name: "More", exact: true });
const closeBacklog = (page: Page) => backlogPanel(page).getByRole("button", { name: "Close backlog" });
const subtasks = (editor: Locator) => editor.getByRole("region", { name: /^Subtasks/ });
const titleButton = (page: Page, title: string) => backlogRow(page, title).getByRole("button", { name: title, exact: true });
const backlogTree = (page: Page) => taskTree(page, backlogPanel(page));
const backlogOutline = (page: Page) => outline(page, backlogPanel(page));

/** Selects the lists' row by focus (the selection follows focus) and presses `b`. */
async function toggleBacklog(page: Page, title: string): Promise<void> {
  await taskRow(page, title).getByRole("button", { name: title, exact: true }).first().focus();
  await pressKeys(page, ["b"]);
}

/** Types each title into the editor's "Add subtask" field (Enter keeps the focus there). */
async function addSubtasks(page: Page, editor: Locator, ...titles: string[]): Promise<void> {
  const add = subtasks(editor).getByRole("textbox", { name: "Add subtask" });
  await add.click();
  for (const title of titles) {
    await add.fill(title);
    await page.keyboard.press("Enter");
    await expect(add).toHaveValue("");
  }
}

test("b moves a scheduled task and its subtasks out of the lists and the calendar; g b shows them; one ⌘Z brings everything back with the date", async ({
  browser,
}) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Plan", "Other"]);
  const editor = await openEditor(page, "Plan");
  await addSubtasks(page, editor, "Draft", "Review");
  await setSchedule(page, editor, { preset: "Today" });
  await expect(bar(page, "Plan")).toHaveCount(1);
  await editor.getByRole("textbox", { name: "Task title" }).press("Escape"); // the compact editor has no ×
  await expect.poll(() => taskTree(page)).toEqual(["• Plan ▾", "  • Draft", "  • Review", "• Other"]);

  await toggleBacklog(page, "Plan");
  await expect(page.getByText("Moved to backlog")).toBeVisible();
  await expect.poll(() => taskTree(page)).toEqual(["• Other"]);
  await expect(bar(page, "Plan")).toHaveCount(0); // the date went with it

  await openBacklog(page);
  await expect(closeBacklog(page)).toBeFocused();
  await expect.poll(() => backlogTree(page)).toEqual(["• Plan ▾", "  • Draft", "  • Review"]);
  await expect(backlogPanel(page).getByText("Other")).toHaveCount(0);

  // One ⌘Z: the statuses and the date come back (the backlog is empty, the lists are whole).
  await undo(page);
  await expect(backlogPanel(page).getByText("The backlog is empty")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(backlogPanel(page)).toHaveCount(0);
  await expect.poll(() => taskTree(page)).toEqual(["• Plan ▾", "  • Draft", "  • Review", "• Other"]);
  await expect(bar(page, "Plan")).toHaveCount(1);
  await page.context().close();
});

test("c and + Add task in the backlog create backlog tasks that never show in the lists; Esc closes the draft, then the panel", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Kept"]);
  await blur(page);

  await openBacklog(page);
  await expect(backlogPanel(page).getByText("The backlog is empty")).toBeVisible();
  await expect(backlogPanel(page).getByText("Press B on a task to move it here.")).toBeVisible();
  await pressKeys(page, ["c"]);
  await expect(draft(page)).toBeFocused();
  await expect(draft(page)).toHaveAttribute("placeholder", "Add a backlog task to Inbox");
  await draft(page).fill("Later one");
  await draft(page).press("Enter");
  await expect(draft(page)).toHaveValue("");
  await draft(page).press("Escape");
  await expect(draft(page)).toHaveCount(0);
  await expect.poll(() => backlogTree(page)).toEqual(["• Later one"]);

  // The Inbox group now has an add row of its own.
  await backlogPanel(page).getByRole("button", { name: "Add backlog task to Inbox" }).click();
  await expect(draft(page)).toBeFocused();
  await draft(page).fill("Later two");
  await draft(page).press("Enter");
  await expect(draft(page)).toHaveValue("");
  await draft(page).press("Escape");
  await expect.poll(() => backlogTree(page)).toEqual(["• Later one", "• Later two"]);

  await closeBacklog(page).click();
  await expect(backlogPanel(page)).toHaveCount(0);
  await expect.poll(() => taskTree(page)).toEqual(["• Kept"]); // a backlog task never shows in the lists
  await expect(card(page, "Later one")).toHaveCount(0);
  await page.context().close();
});

test("the backlog groups by list, priority and tag, showing only the groups that hold backlog tasks", async ({ browser }) => {
  const { page, workspaceId } = await signedInPage(browser);
  // Six tasks, the odd ones in the backlog (1, 3, 5), tagged seedtag01, seedtag00, seedtag02.
  const titles = await seedTasks(page, workspaceId, 6, { tags: 3, backlog: 0.5 });
  await expect(taskRow(page, titles[0]!)).toBeVisible();
  await blur(page);
  await openBacklog(page);
  const backlogTitles = [titles[1]!, titles[3]!, titles[5]!];
  await expect.poll(() => backlogTree(page)).toEqual(backlogTitles.map((t) => `• ${t}`));

  // Tag: one group per tag with backlog tasks, alphabetical; the tags of the to-do tasks have none.
  await groupBy(page, "Tag");
  await expect.poll(() => backlogOutline(page)).toEqual([
    expect.stringContaining(seededTag(0)),
    `• ${titles[3]}`,
    expect.stringContaining(seededTag(1)),
    `• ${titles[1]}`,
    expect.stringContaining(seededTag(2)),
    `• ${titles[5]}`,
  ]);

  // Priority: High holds the one given `1`, the others are None; Low, Medium have no row.
  await groupBy(page, "Priority");
  await expect.poll(() => backlogOutline(page)).toEqual([expect.stringContaining("None"), ...backlogTitles.map((t) => `• ${t}`)]);
  await pressKeys(page, ["j", "1"]);
  await expect.poll(() => backlogOutline(page)).toEqual([
    expect.stringContaining("High"),
    `• ${backlogTitles[0]}`,
    expect.stringContaining("None"),
    `• ${backlogTitles[1]}`,
    `• ${backlogTitles[2]}`,
  ]);
  await page.context().close();
});

test("j, x and Enter work in the backlog: the selection, a completion that leaves the panel, the compact editor", async ({ browser }) => {
  const { page, workspaceId } = await signedInPage(browser);
  const titles = await seedTasks(page, workspaceId, 3, { backlog: 1 });
  await expect(taskRow(page, seededTitle(0))).toHaveCount(0); // none of them is in the lists
  await expect.poll(async () => (await page.getByRole("button", { name: "More", exact: true }).count()) > 0).toBe(true);
  await blur(page);
  await openBacklog(page);
  await expect(backlogRows(page)).toHaveCount(3);

  await pressKeys(page, ["j"]);
  await expect(titleButton(page, titles[0]!)).toBeFocused();
  await expect(backlogRows(page).first()).toHaveClass(/selected/);
  await pressKeys(page, ["j"]);
  await expect(titleButton(page, titles[1]!)).toBeFocused();
  await expect(backlogRow(page, titles[1]!)).toHaveClass(/selected/);

  // Enter opens the selected task in the compact editor, which keeps the backlog's tint on it.
  await page.keyboard.press("Enter");
  const editor = compactEditor(page);
  await expect(editor.getByRole("textbox", { name: "Task title" })).toHaveValue(titles[1]!);
  await page.keyboard.press("Escape");
  await expect(editor).toHaveCount(0);

  // x completes it: it lingers, then leaves the backlog (done tasks show in their list's Completed).
  await blur(page);
  await titleButton(page, titles[1]!).focus();
  await pressKeys(page, ["x"]);
  await expect(backlogRows(page)).toHaveCount(2, { timeout: 10_000 });
  await expect(backlogRow(page, titles[1]!)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(sidebar(page).getByRole("button", { name: /^Completed \(1\)/ })).toBeVisible();
  await page.context().close();
});

test("a backlog task dragged onto a day is scheduled, takes its subtasks out of the backlog and shows in the lists", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Plan"]);
  const editor = await openEditor(page, "Plan");
  await addSubtasks(page, editor, "Draft");
  await editor.getByRole("textbox", { name: "Task title" }).press("Escape"); // the compact editor has no ×
  await toggleBacklog(page, "Plan");
  await blur(page);
  await openBacklog(page);
  await expect.poll(() => backlogTree(page)).toEqual(["• Plan ▾", "  • Draft"]);
  const left = (await leftDate(page))!;
  await ribbon(page).evaluate((el) => (el.scrollTop = 480));
  await frame(page);

  const day = dayColumn(page, addDays(left, 1));
  const box = (await day.boundingBox())!;
  const drag = await startDrag(page, backlogRow(page, "Plan"));
  await drag.at(box.x + box.width / 2, box.y + 610);
  await drag.drop();
  await expect(day.locator(".card").filter({ hasText: "Plan" })).toHaveCount(1, { timeout: 10_000 });

  // The task is scheduled and its subtask left the backlog with it: the backlog is empty, the lists whole.
  await expect(backlogPanel(page).getByText("The backlog is empty")).toBeVisible();
  await expect(backlogRows(page)).toHaveCount(0);
  // The task that held focus left the panel: focus fell back to the search field, and × closes the panel.
  await closeBacklog(page).click();
  await expect(backlogPanel(page)).toHaveCount(0);
  await expect.poll(() => taskTree(page)).toEqual(["• Plan ▾", "  • Draft"]);
  await expect(card(page, "Draft")).toHaveCount(0); // the subtask stays unscheduled

  // One ⌘Z undoes the whole drop: the date goes and both are in the backlog again.
  await undo(page);
  await expect(card(page, "Plan")).toHaveCount(0);
  await expect.poll(() => taskTree(page)).toEqual([]);
  await page.context().close();
});

test("⌘F finds a backlog task and marks it Backlog, in the lists and in the backlog", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Findme alpha", "Findme beta"]);
  await toggleBacklog(page, "Findme beta");
  await blur(page);
  const mod = await modKey(page);

  await page.keyboard.press(`${mod}+f`);
  await expect(field(page)).toBeFocused();
  await field(page).fill("findme");
  await expect(results(page).locator("[data-task-id]")).toHaveCount(2);
  const marked = results(page).locator("[data-task-id]").filter({ hasText: "Findme beta" });
  await expect(marked.getByText("Backlog", { exact: true })).toBeVisible();
  await expect(results(page).locator("[data-task-id]").filter({ hasText: "Findme alpha" }).getByText("Backlog", { exact: true })).toHaveCount(0);

  // The same search typed in the backlog's header: results are global, the mark tells them apart. Esc clears the
  // query, the next Esc leaves the field, the third closes the panel.
  await page.keyboard.press("Escape");
  await expect(field(page)).toHaveValue("");
  await page.keyboard.press("Escape");
  await expect(field(page)).not.toBeFocused();
  await openBacklog(page);
  await backlogField(page).click();
  await backlogField(page).fill("findme");
  await expect(results(page).locator("[data-task-id]")).toHaveCount(2);
  await expect(results(page).locator("[data-task-id]").filter({ hasText: "Findme beta" }).getByText("Backlog", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(backlogField(page)).toHaveValue("");
  await expect(backlogPanel(page)).toBeVisible();
  await page.keyboard.press("Escape"); // the empty field gives up its focus
  await expect(backlogField(page)).not.toBeFocused();
  await expect(backlogPanel(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(backlogPanel(page)).toHaveCount(0);
  await expect(sidebar(page)).toBeVisible();
  await page.context().close();
});

test("Esc and × close the backlog and focus goes back to ⋯; the ⋯ menu opens it, and the trash from it", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Kept"]);
  await blur(page);

  await openBacklog(page);
  await expect(closeBacklog(page)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(backlogPanel(page)).toHaveCount(0);
  await expect(more(page)).toBeFocused();

  // The ⋯ menu of the lists opens the backlog; its × closes it.
  await more(page).click();
  await page.getByRole("menuitem", { name: "Go to backlog", exact: true }).click();
  await expect(backlogPanel(page)).toBeVisible();
  await expect(closeBacklog(page)).toBeFocused();
  await closeBacklog(page).click();
  await expect(backlogPanel(page)).toHaveCount(0);
  await expect(more(page)).toBeFocused();

  // The backlog's ⋯ menu names its own close and goes on to the trash.
  await openBacklog(page);
  await more(page).click();
  await expect(page.getByRole("menuitem", { name: "Close backlog", exact: true })).toBeVisible();
  await page.getByRole("menuitem", { name: "Go to trash", exact: true }).click();
  await expect(trashPanel(page)).toBeVisible();
  await expect(backlogPanel(page)).toHaveCount(0);
  await expect(trashPanel(page).getByRole("button", { name: "Close trash" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(trashPanel(page)).toHaveCount(0);
  await expect(sidebar(page)).toBeVisible();
  await page.context().close();
});

test("with the compact editor open Esc closes the editor and leaves the backlog; g b g b round trips without losing the lists", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Plan"]);
  await toggleBacklog(page, "Plan");
  await blur(page);
  await openBacklog(page);

  await titleButton(page, "Plan").click();
  const editor = compactEditor(page);
  await expect(editor.getByRole("textbox", { name: "Task title" })).toHaveValue("Plan");
  await page.keyboard.press("Escape");
  await expect(editor).toHaveCount(0);
  await expect(backlogPanel(page)).toBeVisible();

  // A toggle: `g b` closes it, `g b` opens it again.
  await blur(page);
  await pressKeys(page, ["g", "b"]);
  await expect(backlogPanel(page)).toHaveCount(0);
  await expect.poll(() => taskTree(page)).toEqual([]);
  await pressKeys(page, ["g", "b"]);
  await expect(backlogPanel(page)).toBeVisible();
  await expect.poll(() => backlogTree(page)).toEqual(["• Plan"]);
  await page.context().close();
});

test("g i from the backlog shows the lists with the Inbox focused; so does Go to list from the palette", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createList(page, "Work");
  await createTasksIn(page, "Inbox", ["Plan"]);
  await toggleBacklog(page, "Plan");
  await blur(page);
  await openBacklog(page);

  await blur(page);
  await pressKeys(page, ["g", "i"]);
  await expect(backlogPanel(page)).toHaveCount(0);
  await expect(sidebar(page)).toBeVisible();
  await expect(sidebar(page).getByRole("button", { name: "Inbox", exact: true })).toBeFocused();

  // "Go to list" from the palette while the backlog shows: the lists with that list's row focused. (`list.new`
  // has no palette row, so the new-list port's switch is the unit tests'.)
  await openBacklog(page);
  const mod = await modKey(page);
  await blur(page);
  await page.keyboard.press(`${mod}+k`);
  await page.getByRole("combobox", { name: "Search or run a command" }).fill("Work");
  await page.locator('[data-overlay="palette"]').getByRole("group", { name: "Lists" }).getByRole("option", { name: /^Work/ }).click();
  await expect(backlogPanel(page)).toHaveCount(0);
  await expect(sidebar(page).getByRole("button", { name: "Work", exact: true })).toBeFocused();
  await page.context().close();
});

test("the date panel of a backlog subtask under a backlog parent says to move the parent out first", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Plan"]);
  const editor = await openEditor(page, "Plan");
  await addSubtasks(page, editor, "Draft");
  await editor.getByRole("textbox", { name: "Task title" }).press("Escape"); // the compact editor has no ×
  await toggleBacklog(page, "Plan");
  await blur(page);
  await openBacklog(page);

  await titleButton(page, "Draft").click();
  const draftEditor = compactEditor(page);
  await expect(draftEditor.getByRole("textbox", { name: "Task title" })).toHaveValue("Draft");
  await scheduleChip(draftEditor).click();
  const panel = page.getByRole("dialog", { name: "Schedule" });
  await expect(panel.getByText("Move the parent task out of the backlog first")).toBeVisible();
  await expect(panel.getByRole("button", { name: "Today", exact: true })).toBeDisabled();
  await expect(panel.getByRole("button", { name: "Tomorrow", exact: true })).toBeDisabled();
  await page.context().close();
});

test("on a 390 px viewport g b from the calendar pane shows the lists pane with the backlog; the pane switch keeps it", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Plan"]);
  await toggleBacklog(page, "Plan");

  const narrow = await page.context().browser()!.newContext({ baseURL: page.url(), viewport: { width: 390, height: 844 } });
  await narrow.addCookies(await page.context().cookies());
  const phone = await narrow.newPage();
  await phone.goto("/app/");
  await expect(phone.locator("[data-testid=shell]")).toBeVisible();
  await expect(sidebar(phone).getByRole("status")).toHaveCount(0);
  const paneSwitch = phone.getByRole("radiogroup", { name: "Pane" });
  await paneSwitch.getByRole("radio", { name: "Calendar" }).click();
  await expect(sidebar(phone)).toBeHidden();
  await blur(phone);

  await pressKeys(phone, ["g", "b"]);
  await expect(paneSwitch.getByRole("radio", { name: "Lists" })).toBeChecked();
  await expect(backlogPanel(phone)).toBeVisible();
  await expect(backlogRow(phone, "Plan")).toBeVisible();
  expect(((await backlogPanel(phone).boundingBox())!).width).toBeGreaterThanOrEqual(389); // full width

  // The pane switch to the calendar and back keeps the panel (F8).
  await paneSwitch.getByRole("radio", { name: "Calendar" }).click();
  await expect(backlogPanel(phone)).toBeHidden();
  await paneSwitch.getByRole("radio", { name: "Lists" }).click();
  await expect(backlogPanel(phone)).toBeVisible();
  await expect(backlogRow(phone, "Plan")).toBeVisible();
  await narrow.close();
  await page.context().close();
});
