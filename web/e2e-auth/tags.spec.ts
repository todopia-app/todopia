import { expect, test, type Locator, type Page } from "@playwright/test";
import { taskRow, createTasksIn, groupBy, openEditor, outline, sidebar, signedInPage, startDrag, undo } from "./session";

// Tags through the real app (spec M2c §6.4, §5.3, §10.1): the editor's tag field, the Tag grouping,
// a drag between tag groups, and the same tag added to the same task from two clients at once.

const removeButtons = (editor: Locator) => editor.getByRole("button", { name: /^Remove tag / });
const tagField = (editor: Locator) => editor.getByRole("combobox", { name: "Add tag" });
const groupByTag = (page: Page) => groupBy(page, "Tag");
/** A tag group's header row in the Tag grouping. */
const group = (page: Page, name: string) => sidebar(page).locator("[data-key^='g:']").filter({ hasText: new RegExp(`^\\s*${name}\\b`) });

/** Adds each name from the editor's tag field (typed + Enter: an existing tag, else a new one). */
async function addTags(page: Page, editor: Locator, ...names: string[]) {
  const field = tagField(editor);
  if (!(await field.isVisible())) await editor.getByRole("button", { name: "Add tag" }).click();
  for (const name of names) {
    await field.fill(name);
    await page.keyboard.press("Enter");
  }
}

test("the tag field adds an existing tag, creates one by name, removes by × and by Backspace", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Gift", "Card"]);

  let editor = await openEditor(page, "Gift");
  await editor.getByRole("button", { name: "Add tag" }).click();
  await tagField(editor).fill("work");
  await expect(editor.getByRole("listbox", { name: "Tags" }).getByRole("option")).toHaveText(['Create tag "work"']);
  await page.keyboard.press("Enter");
  await addTags(page, editor, "home");
  await expect(removeButtons(editor)).toHaveCount(2);
  await expect(editor.getByRole("button", { name: "Remove tag home" })).toBeVisible();
  await expect(editor.getByRole("button", { name: "Remove tag work" })).toBeVisible();

  // × on a chip removes that tag.
  await editor.getByRole("button", { name: "Remove tag home" }).click();
  await expect(removeButtons(editor)).toHaveCount(1);
  await expect(editor.getByRole("button", { name: "Remove tag work" })).toBeVisible();

  // Backspace in the empty field removes the last chip.
  await editor.getByRole("button", { name: "Add tag" }).click();
  await expect(tagField(editor)).toHaveValue("");
  await page.keyboard.press("Backspace");
  await expect(removeButtons(editor)).toHaveCount(0);

  // Another task: an existing tag (listed once a substring of it is typed), then a new one by click.
  await page.keyboard.press("Escape"); // closes the field only
  await expect(tagField(editor)).toHaveCount(0);
  await expect(editor).toBeVisible();
  await page.keyboard.press("Escape"); // and then the editor
  await expect(editor).toHaveCount(0);
  editor = await openEditor(page, "Card");
  await editor.getByRole("button", { name: "Add tag" }).click();
  await tagField(editor).fill("wo");
  await expect(editor.getByRole("listbox", { name: "Tags" }).getByRole("option")).toHaveText(["work", 'Create tag "wo"']);
  await page.keyboard.press("Enter"); // the first option, the existing tag
  await tagField(editor).fill("x");
  await editor.getByRole("option", { name: 'Create tag "x"' }).click();
  await expect(removeButtons(editor)).toHaveCount(2);
  await expect(editor.getByRole("button", { name: "Remove tag work" })).toBeVisible();
  await expect(editor.getByRole("button", { name: "Remove tag x" })).toBeVisible();

  // Whitespace is refused and writes nothing.
  await tagField(editor).fill("two words");
  await expect(editor.getByRole("alert")).toHaveText("Tags cannot contain spaces");
  await page.keyboard.press("Enter");
  await expect(removeButtons(editor)).toHaveCount(2);
  await page.context().close();
});

test("Tag grouping: alphabetical tag groups, then No tags; a task with two tags shows under both", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Gift", "Card", "Note"]);
  let editor = await openEditor(page, "Gift");
  await addTags(page, editor, "work", "home");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  editor = await openEditor(page, "Card");
  await addTags(page, editor, "work");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(editor).toHaveCount(0);

  await groupByTag(page);
  await expect.poll(() => outline(page)).toEqual(["home 1", "• Gift", "work 2", "• Gift", "• Card", "No tags 1", "• Note"]);

  // Removing a tag in the editor moves the task between groups at once.
  editor = await openEditor(page, "Gift");
  await editor.getByRole("button", { name: "Remove tag home" }).click();
  await expect.poll(() => outline(page)).toEqual(["home", "work 2", "• Gift", "• Card", "No tags 1", "• Note"]);
  await page.context().close();
});

test("dragging a task from one tag group to another retags it; ⌘Z restores it in one step", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Gift", "Card"]);
  let editor = await openEditor(page, "Gift");
  await addTags(page, editor, "home");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  editor = await openEditor(page, "Card");
  await addTags(page, editor, "work");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(editor).toHaveCount(0);
  await groupByTag(page);
  const before = ["home 1", "• Gift", "work 1", "• Card", "No tags"];
  await expect.poll(() => outline(page)).toEqual(before);

  const d = await startDrag(page, taskRow(page, "Card"));
  await d.over(group(page, "home"));
  await expect(sidebar(page).locator(".inside")).toHaveCount(1);
  await d.drop();
  // Removed from the source group, added to the target: Card is under home only.
  await expect.poll(() => outline(page)).toEqual(["home 2", "• Gift", "• Card", "work", "No tags"]);

  await undo(page);
  await expect.poll(() => outline(page)).toEqual(before);
  await page.context().close();
});

test("the same tag added to the same task from two clients (one offline meanwhile): one chip each, no error notice", async ({ browser }) => {
  const { page: a } = await signedInPage(browser);
  await createTasksIn(a, "Inbox", ["Gift", "Card"]);
  // The tag exists (on Card) before the race, so both clients link the same tag to Gift: the link
  // id is a UUIDv5 of the pair, so the two mutations are the same row (Review Focus 4).
  let editor = await openEditor(a, "Card");
  await addTags(a, editor, "work");
  await a.keyboard.press("Escape");
  await a.keyboard.press("Escape");
  await expect(a.locator('[data-sync="synced"]')).toBeAttached();

  const context = await browser.newContext({ baseURL: a.url(), storageState: await a.context().storageState() });
  const b = await context.newPage();
  await b.goto("/app/");
  await expect(b.locator("[data-testid=shell]")).toBeVisible();
  await expect(taskRow(b, "Gift")).toBeVisible();

  editor = await openEditor(a, "Gift");
  const editorB = await openEditor(b, "Gift");
  // B goes offline (its open socket stalls) and adds the tag: that mutation waits in B's outbox.
  // A adds the same tag and syncs. B then comes back and sends its own, which the server has seen
  // from A already: a duplicate create of the same link, in this order every time.
  await b.context().setOffline(true);
  await editorB.getByRole("button", { name: "Add tag" }).click();
  await tagField(editorB).fill("work");
  await expect(editorB.getByRole("listbox", { name: "Tags" }).getByRole("option").first()).toHaveText("work");
  await b.keyboard.press("Enter");
  await expect(editorB.getByRole("button", { name: "Remove tag work" })).toHaveCount(1);
  await expect(b.locator('[data-pending="1"]')).toBeAttached();

  await editor.getByRole("button", { name: "Add tag" }).click();
  await tagField(editor).fill("work");
  await a.keyboard.press("Enter");
  await expect(editor.getByRole("button", { name: "Remove tag work" })).toHaveCount(1);
  await expect(a.locator('[data-sync="synced"]')).toBeAttached();

  await b.context().setOffline(false);
  for (const [page, e] of [[a, editor] as const, [b, editorB] as const]) {
    await expect(page.locator('[data-sync="synced"]')).toBeAttached();
    await expect(e.getByRole("button", { name: "Remove tag work" })).toHaveCount(1);
  }
  for (const page of [a, b]) await expect(page.locator("[aria-live] .message")).toHaveCount(0);
  // Both clients agree after a reload, too: one link, not two.
  for (const page of [a, b]) {
    await page.reload();
    await expect(page.locator("[data-testid=shell]")).toBeVisible();
    await groupByTag(page);
    await expect.poll(() => outline(page)).toEqual(["work 2", "• Gift", "• Card", "No tags"]);
  }
  await context.close();
  await a.context().close();
});
