import { expect, test, type Page } from "@playwright/test";
import { accountMenu, groupBy, holdSync, modKey, newTaskField, openNewTask, sidebar, signedInPage, expectGrouping } from "./session";

// The Inbox planner through the real UI against the real server (spec M1c §6.2): create, rename,
// complete, delete, undo/redo, persistence and sync. Every test starts from its own
// `signedInPage` (a fresh user; no auth endpoint is called).

/** The visible rows' titles, in order (the collapsed "Completed" section renders none). */
const rows = (page: Page) => sidebar(page).locator("[data-task-id]");
const row = (page: Page, title: string) => rows(page).filter({ has: page.getByRole("button", { name: title, exact: true }) });

/** Types each title into the sidebar's add-task draft (opened with `c` when it is closed) and presses Enter (focus stays in the draft). */
async function create(page: Page, ...titles: string[]) {
  if (await newTaskField(page).isVisible()) await newTaskField(page).focus();
  else await openNewTask(page);
  for (const t of titles) {
    await page.keyboard.type(t);
    await page.keyboard.press("Enter");
  }
}

/** Moves focus to the page itself, where single-key and `mod` shortcuts apply. */
const blur = (page: Page) => page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

test("c, type, Enter creates tasks in typing order; ⌘Z in the empty field undoes the last create", { tag: "@smoke" }, async ({ browser }) => {
  const { page } = await signedInPage(browser);
  const mod = await modKey(page);

  await page.keyboard.press("c");
  await expect(newTaskField(page)).toBeFocused();
  for (const t of ["One", "Two", "Three"]) {
    await page.keyboard.type(t);
    await page.keyboard.press("Enter");
  }
  await expect(rows(page)).toHaveText(["One", "Two", "Three"]);
  await expect(newTaskField(page)).toBeFocused();
  await expect(newTaskField(page)).toHaveValue("");

  await page.keyboard.press(`${mod}+z`);
  await expect(rows(page)).toHaveText(["One", "Two"]);
  await page.keyboard.press(`${mod}+Shift+z`);
  await expect(rows(page)).toHaveText(["One", "Two", "Three"]);
  await page.context().close();
});

test("rename inline (⌘Z in the input undoes typing only), complete and un-complete", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  const mod = await modKey(page);
  await create(page, "One", "Two", "Three");
  await expect(rows(page)).toHaveText(["One", "Two", "Three"]);

  // A click on the title opens the editor (M2c); the inline rename is the menu's "Rename".
  await page.getByRole("button", { name: "Two", exact: true }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Rename", exact: true }).click();
  const input = page.getByRole("textbox", { name: "Task title" });
  await expect(input).toHaveValue("Two");
  await page.keyboard.type("Renamed"); // replaces the selected title
  await expect(input).toHaveValue("Renamed");
  await page.keyboard.press(`${mod}+z`); // native text undo, not the last command
  await expect(input).not.toHaveValue("Renamed");
  await expect(input).toBeVisible();
  await expect(rows(page)).toHaveCount(3);

  await input.fill("Deux");
  await input.press("Enter");
  await expect(rows(page)).toHaveText(["One", "Deux", "Three"]);

  await page.getByRole("checkbox", { name: "Complete Deux" }).click();
  await expect(rows(page)).toHaveText(["One", "Three"]);
  const completed = sidebar(page).getByRole("button", { name: "Completed (1)" });
  await expect(completed).toBeVisible();

  await completed.click();
  await page.getByRole("checkbox", { name: "Mark Deux as not done" }).click();
  await expect(completed).toHaveCount(0);
  await expect(rows(page)).toHaveText(["One", "Deux", "Three"]); // back in its place
  await page.context().close();
});

test("delete from the row's button; the notice's Undo brings it back", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await create(page, "Keep", "Drop");
  await expect(rows(page)).toHaveText(["Keep", "Drop"]);

  await row(page, "Drop").hover();
  await row(page, "Drop").getByRole("button", { name: "Delete Drop", exact: true }).click();
  await expect(rows(page)).toHaveText(["Keep"]);
  await expect(page.getByText("Task deleted")).toBeVisible();

  await page.getByRole("button", { name: "Undo" }).click();
  await expect(rows(page)).toHaveText(["Keep", "Drop"]);
  await expect(page.getByText("Task deleted")).toHaveCount(0);
  await page.context().close();
});

test("⌘Z / ⇧⌘Z across rename, complete and delete", { tag: "@smoke" }, async ({ browser }) => {
  const { page } = await signedInPage(browser);
  const mod = await modKey(page);
  await create(page, "Alpha", "Other");

  await page.getByRole("button", { name: "Alpha", exact: true }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Rename", exact: true }).click();
  await page.getByRole("textbox", { name: "Task title" }).fill("Beta");
  await page.keyboard.press("Enter");
  await expect(rows(page)).toHaveText(["Beta", "Other"]);
  await page.getByRole("checkbox", { name: "Complete Beta" }).click();
  await expect(rows(page)).toHaveText(["Other"]);
  await row(page, "Other").hover();
  await row(page, "Other").getByRole("button", { name: "Delete Other", exact: true }).click();
  await expect(rows(page)).toHaveCount(0);

  await blur(page);
  const undo = () => page.keyboard.press(`${mod}+z`);
  const redo = () => page.keyboard.press(`${mod}+Shift+z`);
  await undo(); // delete
  await expect(rows(page)).toHaveText(["Other"]);
  await undo(); // complete
  await expect(rows(page)).toHaveText(["Beta", "Other"]);
  await undo(); // rename
  await expect(rows(page)).toHaveText(["Alpha", "Other"]);

  await redo();
  await expect(rows(page)).toHaveText(["Beta", "Other"]);
  await redo();
  await expect(rows(page)).toHaveText(["Other"]);
  await redo();
  await expect(rows(page)).toHaveCount(0);
  await page.context().close();
});

test("tasks reach a second tab (sync) and survive a reload without the server (IndexedDB)", { tag: "@smoke" }, async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await create(page, "First", "Second");
  await expect(page.locator('[data-sync="synced"]')).toBeAttached();

  const other = await page.context().newPage();
  await other.goto("/app/");
  await expect(rows(other)).toHaveText(["First", "Second"]);
  await create(page, "Third");
  await expect(rows(other)).toHaveText(["First", "Second", "Third"]);
  await other.close();

  // With the sync server cut off, the rows after a reload can only come from IndexedDB.
  await expect(page.locator('[data-sync="synced"]')).toBeAttached();
  await holdSync(page);
  await page.reload();
  await expect(rows(page)).toHaveText(["First", "Second", "Third"]);
  await expect(page.locator('[data-sync="synced"]')).toHaveCount(0);
  await page.context().close();
});

test("offline: a task created right before an immediate reload survives it (hide-time persistence)", { tag: "@smoke" }, async ({ browser }) => {
  const { page } = await signedInPage(browser);
  // Nothing reaches the server from here on: after the reload the task can only come from IndexedDB.
  await holdSync(page);
  await page.reload();
  await expect(page.locator("[data-testid=shell]")).toBeVisible();
  // Frames and timers stand still from here on, so the persistence buffer's frame/timer flush
  // never runs: only the page-hide write can save the task.
  await page.clock.install();
  await page.clock.pauseAt(Date.now() + 60_000);
  await create(page, "Offline");
  await page.reload();
  await expect(rows(page)).toHaveText(["Offline"]);
  await page.context().close();
});

test("the row's context menu: right-click and Shift+F10, Esc returns focus", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await create(page, "One");
  const title = page.getByRole("button", { name: "One", exact: true });
  const menu = page.getByRole("menu");

  // The right-click focused the row, so its task is the selection (M4c): the items state the keys
  // that act on it (`aria-keyshortcuts`; the visible hints stay out of the names).
  const items = `
    - group "Quick actions":
      - menuitem "Complete"
      - menuitem "Duplicate"
    - menuitem "Rename"
    - menuitem "Move to list…"
    - menuitem "Delete task"
  `;
  await title.click({ button: "right" });
  await expect(menu).toMatchAriaSnapshot(items);
  await expect(menu.getByRole("menuitem", { name: "Complete" })).toHaveAttribute("aria-keyshortcuts", "X");
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  expect(await page.evaluate(() => document.activeElement?.closest("[data-task-id]") != null)).toBe(true);

  await title.focus();
  await page.keyboard.press("Shift+F10");
  await expect(menu).toMatchAriaSnapshot(items);
  // Where the platform also sends a native `contextmenu` for the key (Chromium on Windows sends it
  // on keyup, to the focused menu item), the app's menu refuses it.
  const prevented = await page.evaluate(() => {
    const e = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    document.activeElement?.dispatchEvent(e);
    return e.defaultPrevented;
  });
  expect(prevented).toBe(true);
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(title).toBeFocused();

  // "Rename" from the menu switches the row to its input.
  await title.click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Rename" }).click();
  await expect(page.getByRole("textbox", { name: "Task title" })).toBeFocused();
  await page.context().close();
});

test("completing or deleting a row from the keyboard keeps focus on a neighbour", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await create(page, "One", "Two", "Three");
  await expect(rows(page)).toHaveText(["One", "Two", "Three"]);
  const title = (name: string) => page.getByRole("button", { name, exact: true });

  await page.getByRole("checkbox", { name: "Complete Two" }).focus();
  await page.keyboard.press("Space");
  await expect(rows(page)).toHaveText(["One", "Three"]);
  await expect(title("Three")).toBeFocused(); // the next row

  await page.getByRole("button", { name: "Delete Three", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(rows(page)).toHaveText(["One"]);
  await expect(title("One")).toBeFocused(); // the last row: the previous one

  await page.getByRole("button", { name: "Delete One", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(rows(page)).toHaveCount(0);
  await expect(sidebar(page).getByRole("searchbox", { name: "Search tasks" })).toBeFocused(); // nothing left: the search field (M4b A30; the top new-task field is gone)
  await page.context().close();
});

test("global shortcuts are inert behind a modal dialog", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  const mod = await modKey(page);
  await create(page, "Keep");
  await expect(rows(page)).toHaveText(["Keep"]);
  await blur(page);

  await accountMenu(page, "Sign out of all devices");
  const dialog = page.getByRole("dialog", { name: "Sign out of all devices?" });
  await expect(dialog).toBeVisible();

  // Even with focus on the page, `c` and `mod+z` do nothing behind it. (A click on the scrim closes a dialog
  // since the scrim-close polish, `ui` `Dialog`, so the focus leaves it by `blur` alone.)
  await blur(page);
  await page.keyboard.press("c");
  await page.keyboard.press(`${mod}+z`);
  await expect(newTaskField(page)).toHaveCount(0); // no draft opened behind the dialog
  await expect(rows(page)).toHaveText(["Keep"]);
  await expect(dialog).toBeVisible();

  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);
  await page.keyboard.press("c"); // the shortcut works again
  await expect(newTaskField(page)).toBeFocused();
  await page.context().close();
});

test("the grouping is in the sidebar's ⋯ menu: Priority shows the priority groups and names the heading, List brings the tree back", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await expectGrouping(page, "List");
  await expect(sidebar(page).getByRole("radiogroup", { name: "Group by" })).toHaveCount(0); // no switch in the header

  // The menu offers the two groupings not shown.
  await sidebar(page).getByRole("button", { name: "More", exact: true }).click();
  await expect(page.getByRole("menuitem", { name: "Group by list" })).toHaveCount(0);
  await expect(page.getByRole("menuitem", { name: "Group by tag" })).toBeVisible();
  await page.getByRole("menuitem", { name: "Group by priority" }).click();
  await expectGrouping(page, "Priority");
  for (const g of ["High", "Medium", "Low", "None"]) await expect(sidebar(page).getByRole("button", { name: new RegExp(`^${g}`) })).toBeVisible();

  await groupBy(page, "List");
  await expect(sidebar(page).getByRole("button", { name: /^High/ })).toHaveCount(0);
  await page.context().close();
});
