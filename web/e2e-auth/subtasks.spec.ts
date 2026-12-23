import { expect, test, type Locator, type Page } from "@playwright/test";
import { blur, createTasksIn, modKey, openEditor, signedInPage, sidebar, taskRow, taskTree } from "./session";

// Subtasks through the real app (spec M2c §6.3, §5.2, §10.1): the editor's subtask section, the
// nested sidebar tree with its chevrons, Indent / Outdent from the keyboard, collapse that survives
// a reload, and the completion rules (a parent takes its open subtasks with it; reopening goes up).

const subtasks = (editor: Locator) => editor.getByRole("region", { name: /^Subtasks/ });
const addField = (editor: Locator) => subtasks(editor).getByRole("textbox", { name: "Add subtask" });
const completed = (page: Page) => sidebar(page).getByRole("button", { name: /^Completed/ });

/** Types each title into the editor's "Add subtask" field (Enter keeps the focus there). */
async function addSubtasks(page: Page, editor: Locator, ...titles: string[]) {
  const field = addField(editor);
  await field.click();
  for (const title of titles) {
    await field.fill(title);
    await page.keyboard.press("Enter");
    await expect(field).toHaveValue("");
    await expect(field).toBeFocused();
  }
}

test("subtasks are created from the editor's field; the heading counts done of all; the sidebar nests them under a chevron", async ({
  browser,
}) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Trip", "Other"]);
  await expect.poll(() => taskTree(page)).toEqual(["• Trip", "• Other"]);

  const editor = await openEditor(page, "Trip");
  await expect(subtasks(editor)).toHaveAccessibleName("Subtasks"); // no count before the first one
  await addSubtasks(page, editor, "Book flights", "Pack", "Visit");
  await expect(subtasks(editor)).toHaveAccessibleName(/^Subtasks\s+0\/3$/);
  await expect(subtasks(editor).locator("button[data-task-title]")).toHaveText(["Book flights", "Pack", "Visit"]);
  await expect.poll(() => taskTree(page)).toEqual(["• Trip ▾", "  • Book flights", "  • Pack", "  • Visit", "• Other"]);

  // Completing one in the editor: "1/3"; it stays in place in the editor and in the sidebar under its parent, one
  // order in both (closed subtasks shown, owner 2026-11-24), checked.
  await subtasks(editor).getByRole("checkbox", { name: "Complete Pack" }).click();
  await expect(subtasks(editor)).toHaveAccessibleName(/^Subtasks\s+1\/3$/);
  await expect(subtasks(editor).locator("button[data-task-title]")).toHaveText(["Book flights", "Pack", "Visit"]);
  await expect.poll(() => taskTree(page)).toEqual(["• Trip ▾", "  • Book flights", "  • Pack", "  • Visit", "• Other"]);
  await expect(page.getByRole("complementary", { name: "Lists" }).getByRole("checkbox", { name: "Mark Pack as not done" })).toBeChecked();
  await page.context().close();
});

test("Tab indents a subtask under its previous sibling and ⇧Tab outdents it; focus follows", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Parent"]);
  const editor = await openEditor(page, "Parent");
  await addSubtasks(page, editor, "One", "Two", "Three");
  await expect.poll(() => taskTree(page)).toEqual(["• Parent ▾", "  • One", "  • Two", "  • Three"]);

  // Tab on "Two": it becomes a child of "One" (its previous open sibling), shown under it in the editor's tree
  // (owner 2026-12-11), and keeps the focus.
  await subtasks(editor).getByRole("button", { name: "Two", exact: true }).focus();
  await page.keyboard.press("Tab");
  await expect.poll(() => taskTree(page)).toEqual(["• Parent ▾", "  • One ▾", "    • Two", "  • Three"]);
  const two = subtasks(editor).getByRole("button", { name: "Two", exact: true });
  await expect(two).toBeFocused();
  await expect(two.locator("xpath=ancestor::li[1]")).toHaveAttribute("data-depth", "1");
  await expect(subtasks(editor)).toHaveAccessibleName(/^Subtasks\s+0\/2$/);

  // "One" has "Two" now: open "One" and press ⇧Tab on it, which makes it a sibling of "One" again.
  await subtasks(editor).getByRole("button", { name: "One", exact: true }).click();
  await expect(editor.getByRole("textbox", { name: "Task title" })).toHaveValue("One");
  await subtasks(editor).getByRole("button", { name: "Two", exact: true }).focus();
  await page.keyboard.press("Shift+Tab");
  await expect.poll(() => taskTree(page)).toEqual(["• Parent ▾", "  • One", "  • Two", "  • Three"]);
  await expect(subtasks(editor).getByRole("button", { name: "Two", exact: true })).toHaveCount(0);

  // The first subtask has no previous sibling: Tab just moves the focus on.
  await editor.getByRole("textbox", { name: "Task title" }).press("Escape"); // the compact editor has no ×
  await openEditor(page, "Parent");
  const one = subtasks(editor).getByRole("button", { name: "One", exact: true });
  await one.focus();
  await page.keyboard.press("Tab");
  // Not handled as an indent: the focus moved on (to the next control) and nothing changed.
  await expect(one).not.toBeFocused();
  await expect.poll(() => taskTree(page)).toEqual(["• Parent ▾", "  • One", "  • Two", "  • Three"]);
  await page.context().close();
});

test("a collapsed branch stays collapsed after a reload", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Parent", "Sibling"]);
  const editor = await openEditor(page, "Parent");
  await addSubtasks(page, editor, "Child one", "Child two");
  await page.keyboard.press("Escape"); // the field is empty: closes the editor
  await page.keyboard.press("Escape");
  await expect.poll(() => taskTree(page)).toEqual(["• Parent ▾", "  • Child one", "  • Child two", "• Sibling"]);

  await taskRow(page, "Parent").getByRole("button", { name: "Collapse Parent" }).click();
  await expect.poll(() => taskTree(page)).toEqual(["• Parent ▸", "• Sibling"]);
  await expect(page.locator('[data-sync="synced"]')).toBeAttached();

  await page.reload();
  await expect(page.locator("[data-testid=shell]")).toBeVisible();
  await expect.poll(() => taskTree(page)).toEqual(["• Parent ▸", "• Sibling"]);
  await taskRow(page, "Parent").getByRole("button", { name: "Expand Parent" }).click();
  await expect.poll(() => taskTree(page)).toEqual(["• Parent ▾", "  • Child one", "  • Child two", "• Sibling"]);
  await page.context().close();
});

test("the editor's subtask list folds to its heading, by mouse and from ⌘K, and stays folded after a reload", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  const mod = await modKey(page);
  await createTasksIn(page, "Inbox", ["Parent"]);
  let editor = await openEditor(page, "Parent");
  await addSubtasks(page, editor, "Child one", "Child two");
  const toggle = () => subtasks(editor).getByRole("button", { name: /^Subtasks/ });
  await toggle().click();
  await expect(subtasks(editor).locator("li")).toHaveCount(0);
  await expect(addField(editor)).toHaveCount(0);
  await expect(subtasks(editor)).toHaveAccessibleName(/^Subtasks\s+0\/2$/);
  // The sidebar's branch is its own fold.
  await expect.poll(() => taskTree(page)).toEqual(["• Parent ▾", "  • Child one", "  • Child two"]);
  await expect(page.locator('[data-sync="synced"]')).toBeAttached();

  await page.reload();
  await expect(page.locator("[data-testid=shell]")).toBeVisible();
  editor = await openEditor(page, "Parent");
  await expect(toggle()).toHaveAttribute("aria-expanded", "false");

  await page.keyboard.press(`${mod}+k`);
  await page.getByRole("combobox").fill("Expand subtasks");
  await page.keyboard.press("Enter");
  await expect(subtasks(editor).locator("li")).toHaveCount(2);
  await page.context().close();
});

test("completing a parent completes its open subtasks; one ⌘Z reopens all of them", { tag: "@smoke" }, async ({ browser }) => {
  const { page } = await signedInPage(browser);
  const mod = await modKey(page);
  await createTasksIn(page, "Inbox", ["Parent"]);
  let editor = await openEditor(page, "Parent");
  await addSubtasks(page, editor, "Child one", "Child two");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect.poll(() => taskTree(page)).toEqual(["• Parent ▾", "  • Child one", "  • Child two"]);

  await page.getByRole("checkbox", { name: "Complete Parent" }).click();
  await expect.poll(() => taskTree(page)).toEqual([]); // the whole branch left the open tasks
  await expect(completed(page)).toBeVisible();
  // Both subtasks are done, too.
  await completed(page).click();
  editor = await openEditor(page, "Parent");
  await expect(subtasks(editor)).toHaveAccessibleName(/^Subtasks\s+2\/2$/);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(editor).toHaveCount(0);

  await blur(page);
  await page.keyboard.press(`${mod}+z`);
  await expect.poll(() => taskTree(page)).toEqual(["• Parent ▾", "  • Child one", "  • Child two"]);
  await expect(completed(page)).toHaveCount(0);
  await page.context().close();
});

test("deleting a parent from its row takes its subtasks along; one ⌘Z brings the branch back; the server agrees after a reload", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  const mod = await modKey(page);
  await createTasksIn(page, "Inbox", ["Parent", "Other"]);
  const editor = await openEditor(page, "Parent");
  await addSubtasks(page, editor, "Child one", "Child two");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  const branch = ["• Parent ▾", "  • Child one", "  • Child two", "• Other"];
  await expect.poll(() => taskTree(page)).toEqual(branch);
  const remove = async () => {
    await taskRow(page, "Parent").getByRole("button", { name: "Parent", exact: true }).first().hover();
    await sidebar(page).getByRole("button", { name: "Delete Parent" }).click();
    await expect.poll(() => taskTree(page)).toEqual(["• Other"]);
  };

  await remove();
  await blur(page);
  await page.keyboard.press(`${mod}+z`);
  await expect.poll(() => taskTree(page)).toEqual(branch);
  await page.reload();
  await expect.poll(() => taskTree(page)).toEqual(branch);

  // The server trashes the subtree with its parent: a reload reads its state.
  await remove();
  await page.reload();
  await expect.poll(() => taskTree(page)).toEqual(["• Other"]);
  await page.context().close();
});

test("adding a subtask to a done task, or reopening one of its subtasks, reopens the done task", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Parent"]);
  let editor = await openEditor(page, "Parent");
  await addSubtasks(page, editor, "Child");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await page.getByRole("checkbox", { name: "Complete Parent" }).click();
  await expect.poll(() => taskTree(page)).toEqual([]);

  // A new open subtask under the done task reopens it (one step).
  await completed(page).click();
  editor = await openEditor(page, "Parent");
  await addSubtasks(page, editor, "Late addition");
  await expect.poll(() => taskTree(page)).toEqual(["• Parent ▾", "  • Child", "  • Late addition"]); // Child done, shown in place
  await expect(editor.getByRole("checkbox", { name: "Complete Parent" })).toBeVisible(); // open again
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");

  // Complete the branch again, then reopen the old subtask: its done parent comes back with it.
  await page.getByRole("checkbox", { name: "Complete Parent" }).click();
  await expect.poll(() => taskTree(page)).toEqual(["• Parent"]); // "Completed" is still open: the done task is its row
  editor = await openEditor(page, "Parent");
  await subtasks(editor).getByRole("checkbox", { name: "Mark Child as not done" }).click();
  // "Late addition", closed with the branch, stays in place under the reopened parent (closed subtasks shown).
  await expect.poll(() => taskTree(page)).toEqual(["• Parent ▾", "  • Child", "  • Late addition"]);
  await page.context().close();
});
