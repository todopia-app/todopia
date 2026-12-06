import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  taskRow,
  blur,
  createList,
  createTasksIn,
  expectGrouping,
  groupBy,
  listRow,
  modKey,
  newTaskField,
  openEditor,
  openNewTask,
  outline,
  sidebar,
  signedInPage,
  taskTree,
  undo,
} from "./session";

// "+ Add task" rows, the draft and `c` in the real app (spec M4b §8, §11.1): the Inbox's row shows
// when it is empty and hides in a list with tasks until hover or focus; `c` opens the target group's
// draft in each grouping (the Priority group's priority, the Tag group's tag, with one undo step);
// `Enter` keeps the draft for a second task, `Esc` closes it, blur with text creates. Every test
// starts from its own `signedInPage` (a fresh user).

const addRow = (page: Page, group: string) => sidebar(page).getByRole("button", { name: `Add task to ${group}`, exact: true });
const opacity = (row: Locator, value: string) => expect(row).toHaveCSS("opacity", value);
/** A priority group's header button ("Medium", "Medium 1 open"). */
const priorityGroup = (page: Page, name: string) => sidebar(page).getByRole("button", { name: new RegExp(`^${name}\\b`) });
/** A tag group's name button. */
const tagGroup = (page: Page, name: string) => sidebar(page).locator("[data-key^='g:']").getByRole("button", { name, exact: true });

/** Adds each name from the editor's tag field (typed + Enter: an existing tag, else a new one). */
async function addTags(page: Page, editor: Locator, ...names: string[]) {
  const field = editor.getByRole("combobox", { name: "Add tag" });
  if (!(await field.isVisible())) await editor.getByRole("button", { name: "Add tag" }).click();
  for (const name of names) {
    await field.fill(name);
    await page.keyboard.press("Enter");
  }
}

test("the Inbox's add row shows while the Inbox is empty and hides in a list with tasks until hover or focus; a click opens the draft", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  const row = addRow(page, "Inbox");
  await expect(row).toBeVisible();
  await expect(row).toContainText("Add task");
  await opacity(row, "1"); // an empty group: always shown

  await createTasksIn(page, "Inbox", ["First"]);
  await expect(taskRow(page, "First")).toBeVisible();
  await blur(page); // closing the draft leaves the focus on its add row
  await page.mouse.move(2, 2);
  await opacity(row, "0"); // quiet in a list with tasks
  await row.hover();
  await opacity(row, "1");
  await page.mouse.move(2, 2);
  await opacity(row, "0");
  await row.focus();
  await opacity(row, "1");

  await row.click();
  await expect(newTaskField(page)).toBeFocused();
  await expect(newTaskField(page)).toHaveAttribute("placeholder", "Add a task to Inbox");
  await expect(addRow(page, "Inbox")).toHaveCount(0); // the draft takes its place
  await page.keyboard.press("Escape");
  await expect(newTaskField(page)).toHaveCount(0);
  await expect(addRow(page, "Inbox")).toBeVisible();
  await page.context().close();
});

test("c opens the draft of the target list: the Inbox, or the list of the row last focused", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createList(page, "Work");

  await listRow(page, "Work").getByRole("button", { name: /^(Collapse|Expand) / }).focus();
  await expect(await openNewTask(page)).toHaveAttribute("placeholder", "Add a task to Work");
  await page.keyboard.press("Escape");
  await expect(newTaskField(page)).toHaveCount(0);

  await listRow(page, "Inbox").getByRole("button", { name: /^(Collapse|Expand) / }).focus();
  await expect(await openNewTask(page)).toHaveAttribute("placeholder", "Add a task to Inbox");
  await page.keyboard.press("Escape");

  // Work's own row opens its draft and the task lands in Work.
  await addRow(page, "Work").click();
  await expect(newTaskField(page)).toHaveAttribute("placeholder", "Add a task to Work");
  await newTaskField(page).fill("Report");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await expect.poll(() => outline(page)).toEqual(["Inbox", "Work", "• Report", "New list"]);
  await page.context().close();
});

test("the draft: Enter keeps it for a second task, Esc closes it, blur with text creates, an empty blur closes", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createList(page, "Work");
  await listRow(page, "Work").getByRole("button", { name: /^(Collapse|Expand) / }).focus();

  const field = await openNewTask(page);
  await field.fill("One");
  await page.keyboard.press("Enter");
  await expect(taskRow(page, "One")).toBeVisible();
  await expect(field).toHaveValue("");
  await expect(field).toBeFocused(); // still open, for the next one
  await field.fill("Two");
  await page.keyboard.press("Enter");
  await expect(taskRow(page, "Two")).toBeVisible();

  await field.fill("Not created");
  await page.keyboard.press("Escape");
  await expect(newTaskField(page)).toHaveCount(0);
  await expect(taskRow(page, "Not created")).toHaveCount(0);

  // Blur with text creates the task and closes the draft.
  await openNewTask(page);
  await newTaskField(page).fill("Three");
  await sidebar(page).getByRole("heading", { name: "Lists" }).click();
  await expect(newTaskField(page)).toHaveCount(0);
  await expect(taskRow(page, "Three")).toBeVisible();

  // An empty draft just closes.
  await openNewTask(page);
  await sidebar(page).getByRole("heading", { name: "Lists" }).click();
  await expect(newTaskField(page)).toHaveCount(0);
  await expect.poll(() => outline(page)).toEqual(["Inbox", "Work", "• One", "• Two", "• Three", "New list"]);
  await page.context().close();
});

test("Priority grouping: c opens the focused priority group's draft; the task gets that priority and lives in the Inbox", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await groupBy(page, "Priority");
  await expectGrouping(page, "Priority");

  await priorityGroup(page, "Medium").focus();
  const field = await openNewTask(page);
  await expect(field).toHaveAttribute("placeholder", "Add a Medium priority task");
  await field.fill("Review");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await expect(newTaskField(page)).toHaveCount(0);
  await expect.poll(() => outline(page)).toEqual(["High", "Medium 1", "• Review", "Low", "None"]);

  // Another group: the draft names its own priority.
  await priorityGroup(page, "High").focus();
  await expect(await openNewTask(page)).toHaveAttribute("placeholder", "Add a High priority task");
  await page.keyboard.press("Escape");

  const editor = await openEditor(page, "Review");
  await expect(editor.getByRole("button", { name: "Priority: Medium" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(editor).toHaveCount(0);

  await groupBy(page, "List");
  await expectGrouping(page, "List");
  await expect.poll(() => outline(page)).toEqual(["Inbox", "• Review", "New list"]);
  await page.context().close();
});

test("Tag grouping: c opens the focused tag group's draft; the task gets the tag; one ⌘Z removes the task and its link", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Gift"]);
  const editor = await openEditor(page, "Gift");
  await addTags(page, editor, "work");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(editor).toHaveCount(0);

  await groupBy(page, "Tag");
  await expect.poll(() => outline(page)).toEqual(["work 1", "• Gift", "No tags"]);

  await tagGroup(page, "work").focus();
  const field = await openNewTask(page);
  await expect(field).toHaveAttribute("placeholder", "Add a task tagged #work");
  await field.fill("Card");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await expect(newTaskField(page)).toHaveCount(0);
  await expect.poll(() => outline(page)).toEqual(["work 2", "• Gift", "• Card", "No tags"]);

  // The task carries the tag (its editor lists it) and is in the Inbox.
  const card = await openEditor(page, "Card");
  await expect(card.getByRole("button", { name: "Remove tag work" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(card).toHaveCount(0);

  // One undo step: the task and its link go together; redo brings both back.
  await undo(page);
  await expect.poll(() => outline(page)).toEqual(["work 1", "• Gift", "No tags"]);
  await page.keyboard.press(`${await modKey(page)}+Shift+z`);
  await expect.poll(() => outline(page)).toEqual(["work 2", "• Gift", "• Card", "No tags"]);

  // "No tags": a task without a tag, in the Inbox.
  await tagGroup(page, "No tags").focus();
  await expect(await openNewTask(page)).toHaveAttribute("placeholder", "Add a task to Inbox");
  await page.keyboard.press("Escape");
  await page.context().close();
});

test("a task row's + opens a subtask draft after its subtasks: Enter adds the last subtask and keeps it, Esc closes it on the parent (add-subtask spec)", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Parent", "Next"]);
  await expect.poll(() => taskTree(page)).toEqual(["• Parent", "• Next"]);

  const parent = taskRow(page, "Parent");
  await parent.hover();
  await parent.getByRole("button", { name: "Add subtask to Parent" }).click();
  const field = newTaskField(page);
  await expect(field).toBeFocused();
  await expect(field).toHaveAttribute("placeholder", "Add a subtask to Parent");

  await field.fill("Child one");
  await page.keyboard.press("Enter");
  await expect(field).toHaveValue("");
  await expect(field).toBeFocused(); // still open, for the next one
  await field.fill("Child two");
  await page.keyboard.press("Enter");
  await expect(field).toHaveValue("");
  await expect.poll(() => taskTree(page)).toEqual(["• Parent ▾", "  • Child one", "  • Child two", "• Next"]);

  await page.keyboard.press("Escape");
  await expect(newTaskField(page)).toHaveCount(0);
  await expect(parent.locator(":focus")).toHaveCount(1); // the focus is back on the parent's row
  await expect.poll(() => taskTree(page)).toEqual(["• Parent ▾", "  • Child one", "  • Child two", "• Next"]);
  await page.context().close();
});

test("a list row's + opens a draft under the list row: each Enter puts the new task on top and keeps the field, Esc closes it on the list row (UX polish 4)", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createList(page, "Work");
  await createTasksIn(page, "Work", ["Old"]);
  await expect.poll(() => taskTree(page)).toEqual(["• Old"]);

  const work = listRow(page, "Work");
  await work.hover();
  await work.getByRole("button", { name: "Add task at the top of Work" }).click();
  const field = newTaskField(page);
  await expect(field).toBeFocused();
  await expect(field).toHaveAttribute("placeholder", "Add a task to Work");
  await expect(addRow(page, "Work")).toHaveCount(1); // the list's own "+ Add task" row stays, and its name is its alone

  await field.fill("First");
  await page.keyboard.press("Enter");
  await expect(field).toHaveValue("");
  await expect(field).toBeFocused();
  await field.fill("Second");
  await page.keyboard.press("Enter");
  await expect(field).toHaveValue("");
  await expect.poll(() => taskTree(page)).toEqual(["• Second", "• First", "• Old"]);

  await page.keyboard.press("Escape");
  await expect(newTaskField(page)).toHaveCount(0);
  await expect(work.locator(":focus")).toHaveCount(1); // the focus is back on the list's row
  await expect.poll(() => outline(page)).toEqual(["Inbox", "Work", "• Second", "• First", "• Old", "New list"]);
  await page.context().close();
});
