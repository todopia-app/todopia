import { expect, test, type Page, type Route } from "@playwright/test";
import {
  backlogPanel,
  blur,
  createList,
  createTasksIn,
  listRow,
  modKey,
  newTaskField,
  notice,
  openListMenu,
  openTrash,
  outline,
  pressKeys,
  seedList,
  seedTrash,
  selectedRow,
  sidebar,
  signedInPage,
  taskRow,
  taskTree,
  trashEntry,
  trashPanel,
  trashThroughServer,
  undo,
} from "./session";

// The trash in the real app (M5a spec §7, §11.1, ADR 0016): the entries (one per batch), Restore, Delete
// forever and Empty trash, `g t` and the ⋯ menu, a fresh profile's bootstrap, the offline restore and the
// lazy chunk's states. Chromium only (`auth`). Every test starts from its own `signedInPage` (a fresh user).

const closeTrash = (page: Page) => trashPanel(page).getByRole("button", { name: "Close trash" });
const emptyButton = (page: Page) => trashPanel(page).getByRole("button", { name: "Empty trash", exact: true });
const restore = (page: Page, title: string) => trashEntry(page, title).getByRole("button", { name: /^Restore / });
const purge = (page: Page, title: string) => trashEntry(page, title).getByRole("button", { name: /^Delete .* forever$/ });
const dialog = (page: Page, name: string | RegExp) => page.getByRole("dialog", { name });
const entries = (page: Page) => trashPanel(page).getByRole("listitem");
const inTrash = (page: Page) => page.evaluate(() => document.activeElement?.closest("aside")?.getAttribute("aria-label") === "Trash");

/** Deletes the list `name` through its menu (the confirmation when it holds anything). */
async function deleteList(page: Page, name: string): Promise<void> {
  await openListMenu(page, name);
  await page.getByRole("menuitem", { name: "Delete list", exact: true }).click();
  const confirm = dialog(page, `Delete "${name}"?`);
  // Asked or gone: whichever comes, however long the machine takes.
  await expect.poll(async () => (await confirm.isVisible()) || (await listRow(page, name).count()) === 0).toBe(true);
  if (await confirm.isVisible()) await confirm.getByRole("button", { name: "Delete" }).click();
  await expect(listRow(page, name)).toHaveCount(0);
}

/** Deletes the task `title` with `Delete` on its focused row. */
async function deleteTask(page: Page, title: string): Promise<void> {
  await taskRow(page, title).getByRole("button", { name: title, exact: true }).first().focus();
  await pressKeys(page, ["Delete"]);
  await expect(taskRow(page, title)).toHaveCount(0);
}

test("a list with tasks and a task deleted from it earlier are two entries, the nested one's Restore disabled; Restore brings the list back at once and ⌘Z sends it back", async ({
  browser,
}) => {
  const { page } = await signedInPage(browser);
  await createList(page, "Work");
  await createTasksIn(page, "Work", ["Plan", "Ship"]);
  await deleteTask(page, "Plan");
  await deleteList(page, "Work");
  await expect(page.getByText("List deleted")).toBeVisible();
  await blur(page);

  await openTrash(page);
  await expect(closeTrash(page)).toBeFocused();
  await expect(entries(page)).toHaveCount(2);
  await expect(entries(page).nth(0)).toContainText("List “Work” and 1 task"); // newest first
  await expect(entries(page).nth(0)).toContainText("Deleted today · 30 days left");
  await expect(entries(page).nth(1)).toContainText("“Plan”");
  await expect(entries(page).nth(1)).toContainText("In “Work”, which is in the trash");
  await expect(restore(page, "“Plan”")).toBeDisabled();
  await expect(restore(page, "List “Work”")).toBeEnabled();

  await restore(page, "List “Work”").click();
  await expect(notice(page, "List restored")).toBeVisible();
  await expect(entries(page)).toHaveCount(1); // the entry left in the same frame; the nested one is restorable now
  await expect(restore(page, "“Plan”")).toBeEnabled();
  await closeTrash(page).click();
  await expect.poll(() => outline(page)).toEqual(["Inbox", "Work", "• Ship", "New list"]);

  // ⌘Z sends the list and its tasks back to the trash (a fresh batch: the 30 days restart).
  await undo(page);
  await expect(listRow(page, "Work")).toHaveCount(0);
  await openTrash(page);
  await expect(entries(page)).toHaveCount(2);
  await expect(entries(page).nth(0)).toContainText("List “Work” and 1 task");
  await expect(restore(page, "“Plan”")).toBeDisabled();
  await page.context().close();
});

test("Restore of a task puts it back in its list; a task restored from a trashed subtree's container needs the container first", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Buy milk", "Walk dog"]);
  await deleteTask(page, "Walk dog");
  await blur(page);
  await openTrash(page);
  await expect(entries(page)).toHaveCount(1);
  await expect(entries(page).first()).toContainText("“Walk dog”");
  await restore(page, "Walk dog").click();
  await expect(notice(page, "Task restored")).toBeVisible();
  await expect(trashPanel(page).getByText("Trash is empty")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(trashPanel(page)).toHaveCount(0);
  await expect.poll(() => taskTree(page)).toEqual(["• Buy milk", "• Walk dog"]);
  await page.context().close();
});

test("Delete forever asks first, removes the entry and the focus stays in the panel; another device sees it gone", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["One", "Two", "Three"]);
  for (const title of ["One", "Two", "Three"]) await deleteTask(page, title);
  const other = await page.context().browser()!.newContext({ baseURL: page.url() });
  await other.addCookies(await page.context().cookies());
  const phone = await other.newPage();
  await phone.goto("/app/");
  await expect(phone.locator("[data-testid=shell]")).toBeVisible();
  await expect(sidebar(phone).getByRole("status")).toHaveCount(0);
  await blur(page);
  await blur(phone);
  await openTrash(page);
  await openTrash(phone);
  await expect(entries(page)).toHaveCount(3);
  await expect(entries(phone)).toHaveCount(3);

  // Cancel changes nothing.
  await purge(page, "“Two”").click();
  const confirm = dialog(page, "Delete “Two” forever?");
  await expect(confirm).toContainText("This cannot be undone.");
  await confirm.getByRole("button", { name: "Cancel" }).click();
  await expect(confirm).toHaveCount(0);
  await expect(entries(page)).toHaveCount(3);

  // The keyboard path: Enter on the focused button, then Enter on the confirm's Delete forever.
  await purge(page, "“Two”").focus();
  await page.keyboard.press("Enter");
  await expect(confirm).toBeVisible();
  await confirm.getByRole("button", { name: "Delete forever" }).click();
  await expect(confirm).toHaveCount(0);
  await expect(entries(page)).toHaveCount(2);
  await expect(trashEntry(page, "“Two”")).toHaveCount(0);
  // Focus did not fall to the page: it went to the same button of the next entry (newest first: Three, Two, One).
  await expect(purge(page, "“One”")).toBeFocused();
  await expect(entries(phone)).toHaveCount(2); // the other device gets the purge as a delta
  await expect(trashEntry(phone, "“Two”")).toHaveCount(0);

  // No undo for it: ⌘Z undoes the deletion of "Three", not a purge of "Two".
  await undo(page);
  await expect(entries(page)).toHaveCount(1);
  await expect(trashEntry(page, "“Three”")).toHaveCount(0);
  await expect(notice(page, "That item no longer exists.")).toHaveCount(0);
  await other.close();
  await page.context().close();
});

test("Empty trash confirms with the count, deletes every entry forever and hands the focus to ×", async ({ browser }) => {
  const { page, workspaceId } = await signedInPage(browser);
  const titles = await seedTrash(page, workspaceId, 3, "Gone");
  await blur(page);
  await openTrash(page);
  await expect(entries(page)).toHaveCount(titles.length);

  await emptyButton(page).click();
  const confirm = dialog(page, "Empty the trash?");
  await expect(confirm).toContainText("3 items are deleted forever. This cannot be undone.");
  await confirm.getByRole("button", { name: "Cancel" }).click();
  await expect(entries(page)).toHaveCount(3);
  await expect(emptyButton(page)).toBeFocused();

  await emptyButton(page).click();
  await confirm.getByRole("button", { name: "Empty trash" }).click();
  await expect(trashPanel(page).getByText("Trash is empty")).toBeVisible();
  await expect(emptyButton(page)).toBeDisabled();
  await expect.poll(() => inTrash(page)).toBe(true);
  await expect(closeTrash(page)).toBeFocused();
  // A fresh load still sees it empty: the server purged them.
  await page.reload();
  await expect(page.locator("[data-testid=shell]")).toBeVisible();
  await blur(page);
  await openTrash(page);
  await expect(trashPanel(page).getByText("Trash is empty")).toBeVisible();
  await page.context().close();
});

test("a deleted list that held a trashed list warns on Delete forever that the items deleted from it go too", async ({ browser }) => {
  const { page, workspaceId } = await signedInPage(browser);
  const { taskIds } = await seedList(page, workspaceId, "Archive", 2);
  await trashThroughServer(page, workspaceId, [{ kind: "task", id: taskIds[0]! }]); // a task deleted earlier, on its own
  await expect(listRow(page, "Archive")).toBeVisible();
  await deleteList(page, "Archive");
  await blur(page);
  await openTrash(page);
  await expect(entries(page)).toHaveCount(2);
  await purge(page, "List “Archive”").click();
  const confirm = dialog(page, "Delete “Archive” forever?");
  await expect(confirm).toContainText("deleted from it before go too");
  await confirm.getByRole("button", { name: "Delete forever" }).click();
  // The list and what was nested in it are gone together.
  await expect(trashPanel(page).getByText("Trash is empty")).toBeVisible();
  await page.context().close();
});

test("Delete and Backspace on an entry ask for Delete forever and never delete a task; ↑ and ↓ move between entries", async ({ browser }) => {
  const { page, workspaceId } = await signedInPage(browser);
  const titles = await seedTrash(page, workspaceId, 3, "Old");
  await createTasksIn(page, "Inbox", ["Live"]);
  await expect(titles).toHaveLength(3);
  await blur(page);
  await openTrash(page);
  await expect(entries(page)).toHaveCount(3);

  // The same button of the next / previous entry, kept by the column.
  const first = entries(page).nth(0);
  await first.getByRole("button", { name: /^Delete .* forever$/ }).focus();
  await page.keyboard.press("ArrowDown");
  await expect(entries(page).nth(1).getByRole("button", { name: /^Delete .* forever$/ })).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(first.getByRole("button", { name: /^Delete .* forever$/ })).toBeFocused();

  await first.getByRole("button", { name: /^Restore / }).focus();
  await page.keyboard.press("Delete");
  const confirm = dialog(page, /^Delete “Old \d+” forever\?$/);
  await expect(confirm).toBeVisible();
  await confirm.getByRole("button", { name: "Cancel" }).click();
  await expect(confirm).toHaveCount(0);
  await expect(entries(page)).toHaveCount(3);
  await page.keyboard.press("Backspace");
  await expect(confirm).toBeVisible();
  await confirm.getByRole("button", { name: "Cancel" }).click();
  await expect(notice(page, "Task deleted")).toHaveCount(0);

  await page.keyboard.press("Escape");
  await expect(trashPanel(page)).toHaveCount(0);
  await expect.poll(() => taskTree(page)).toEqual(["• Live"]); // nothing was deleted by the keys
  await page.context().close();
});

test("g t and the ⋯ menu toggle the trash; j moves nothing there; c and ⌘F switch to the lists", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Alpha", "Beta"]);
  await blur(page);
  const mod = await modKey(page);

  await pressKeys(page, ["g", "t"]);
  await expect(trashPanel(page)).toBeVisible();
  await expect(sidebar(page)).toBeHidden();
  await expect(closeTrash(page)).toBeFocused();
  await expect(trashPanel(page).getByText("Trash is empty")).toBeVisible();
  await expect(emptyButton(page)).toBeDisabled();
  await pressKeys(page, ["g", "t"]);
  await expect(trashPanel(page)).toHaveCount(0);
  await expect(sidebar(page).getByRole("button", { name: "More", exact: true })).toBeFocused();

  // The lists' ⋯ menu: Go to trash; the trash's own ⋯ names Close trash and goes to the backlog.
  await sidebar(page).getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("menuitem", { name: "Go to trash", exact: true }).click();
  await expect(trashPanel(page)).toBeVisible();
  await trashPanel(page).getByRole("button", { name: "More", exact: true }).click();
  await expect(page.getByRole("menuitem", { name: "Close trash", exact: true })).toBeVisible();
  await page.keyboard.press("Escape"); // the menu's
  await expect(trashPanel(page)).toBeVisible();
  await trashPanel(page).getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("menuitem", { name: "Go to backlog", exact: true }).click();
  await expect(backlogPanel(page)).toBeVisible();
  await expect(trashPanel(page)).toHaveCount(0);
  await expect(backlogPanel(page).getByRole("button", { name: "Close backlog" })).toBeFocused();
  await pressKeys(page, ["g", "t"]); // from the backlog: the trash replaces it
  await expect(trashPanel(page)).toBeVisible();
  await expect(backlogPanel(page)).toHaveCount(0);

  // `j` is not a selection step here: nothing is selected and focus stays on the header.
  await closeTrash(page).focus();
  await pressKeys(page, ["j"]);
  await expect(selectedRow(page)).toHaveCount(0);
  await expect(closeTrash(page)).toBeFocused();
  await pressKeys(page, ["j", "j"]);
  await expect(selectedRow(page)).toHaveCount(0);

  // `c` shows the lists with the new-task draft; ⌘F the lists with the search field.
  await blur(page);
  await pressKeys(page, ["c"]);
  await expect(trashPanel(page)).toHaveCount(0);
  await expect(newTaskField(page)).toBeFocused();
  await page.keyboard.press("Escape");
  await openTrash(page);
  await blur(page);
  await page.keyboard.press(`${mod}+f`);
  await expect(trashPanel(page)).toHaveCount(0);
  await expect(sidebar(page).getByRole("searchbox", { name: "Search tasks" })).toBeFocused();
  await page.context().close();
});

test("a fresh profile sees the same trash after its bootstrap, with the days left", async ({ browser }) => {
  const { page, workspaceId } = await signedInPage(browser);
  const { listId } = await seedList(page, workspaceId, "Old project", 2);
  await trashThroughServer(page, workspaceId, [{ kind: "list", id: listId }]);
  await seedTrash(page, workspaceId, 1, "Stray");

  const fresh = await page.context().browser()!.newContext({ baseURL: page.url() }); // no IndexedDB: a bootstrap
  await fresh.addCookies(await page.context().cookies());
  const other = await fresh.newPage();
  await other.goto("/app/");
  await expect(other.locator("[data-testid=shell]")).toBeVisible();
  await expect(sidebar(other).getByRole("status")).toHaveCount(0);
  await blur(other);
  await openTrash(other);
  await expect(entries(other)).toHaveCount(2);
  await expect(trashEntry(other, "List “Old project” and 2 tasks")).toContainText("Deleted today · 30 days left");
  await expect(trashEntry(other, "“Stray 1”")).toContainText("Deleted today · 30 days left");
  await expect(listRow(other, "Old project")).toHaveCount(0);
  await restore(other, "Old project").click();
  await closeTrash(other).click();
  await expect(listRow(other, "Old project")).toBeVisible();
  await expect.poll(() => taskTree(other)).toEqual(["• Old project 1", "• Old project 2"]);
  await fresh.close();
  await page.context().close();
});

test("Restore offline shows the list's tasks at once; back online the server agrees", async ({ browser }) => {
  const { page, workspaceId } = await signedInPage(browser);
  const { listId } = await seedList(page, workspaceId, "Cabin", 3);
  await trashThroughServer(page, workspaceId, [{ kind: "list", id: listId }]);
  await expect(page.locator('[data-sync="synced"]')).toBeAttached();
  await blur(page);
  await openTrash(page);
  await expect(entries(page)).toHaveCount(1);
  await expect(entries(page).first()).toContainText("List “Cabin” and 3 tasks");

  await page.context().setOffline(true);
  await restore(page, "Cabin").click();
  await expect(trashPanel(page).getByText("Trash is empty")).toBeVisible(); // at once, before the server answers
  await closeTrash(page).click();
  await expect(listRow(page, "Cabin")).toBeVisible();
  await expect.poll(() => taskTree(page)).toEqual(["• Cabin 1", "• Cabin 2", "• Cabin 3"]);

  await page.context().setOffline(false);
  await expect(page.locator('[data-sync="synced"]')).toBeAttached({ timeout: 30_000 });
  // The server agrees: a fresh profile finds the list and its tasks live, and an empty trash.
  const fresh = await page.context().browser()!.newContext({ baseURL: page.url() });
  await fresh.addCookies(await page.context().cookies());
  const other = await fresh.newPage();
  await other.goto("/app/");
  await expect(other.locator("[data-testid=shell]")).toBeVisible();
  await expect(listRow(other, "Cabin")).toBeVisible();
  await expect.poll(() => taskTree(other)).toEqual(["• Cabin 1", "• Cabin 2", "• Cabin 3"]);
  await blur(other);
  await openTrash(other);
  await expect(other.getByRole("complementary", { name: "Trash" }).getByText("Trash is empty")).toBeVisible();
  await fresh.close();
  await page.context().close();
});

test("the trash chunk: Loading… while it arrives, a failure message, and the next open retries", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  const context = page.context();
  await createTasksIn(page, "Inbox", ["Alpha"]);

  // A page that loads before the chunk is asked for: the preload at idle is held back.
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  const other = await context.newPage();
  await other.route(/\/assets\/trash-[^/]*\.js/, async (route) => {
    await held;
    await route.continue();
  });
  await other.goto("/app/");
  await expect(other.locator("[data-testid=shell]")).toBeVisible();
  await expect(sidebar(other).getByRole("status")).toHaveCount(0);
  await blur(other);
  await pressKeys(other, ["g", "t"]);
  await expect(other.getByRole("status").filter({ hasText: "Loading…" })).toBeVisible();
  await expect(trashPanel(other)).toHaveCount(0);
  release();
  await expect(trashPanel(other)).toBeVisible();
  await expect(closeTrash(other)).toBeFocused(); // the header focus asked while loading is honoured on arrival
  await expect(other.getByRole("status").filter({ hasText: "Loading…" })).toHaveCount(0);
  await other.close();

  // A failing chunk shows a message, and the next open retries.
  const failing = await context.newPage();
  const abort = (route: Route) => route.abort("failed");
  await failing.route(/\/assets\/trash-[^/]*\.js/, abort);
  await failing.goto("/app/");
  await expect(failing.locator("[data-testid=shell]")).toBeVisible();
  await expect(sidebar(failing).getByRole("status")).toHaveCount(0);
  await blur(failing);
  await pressKeys(failing, ["g", "t"]);
  await expect(failing.getByText("Trash could not load.")).toBeVisible();
  await failing.unroute(/\/assets\/trash-[^/]*\.js/, abort);
  await pressKeys(failing, ["g", "t"]); // closes the panel
  await expect(failing.getByText("Trash could not load.")).toHaveCount(0);
  await pressKeys(failing, ["g", "t"]);
  await expect(trashPanel(failing)).toBeVisible();
  await failing.close();
  await context.close();
});
