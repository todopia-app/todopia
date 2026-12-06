import { expect, test, type Page } from "@playwright/test";
import {
  accountMenu,
  blur,
  compactEditor,
  createList,
  createTasksIn,
  groupBy,
  listRow,
  modKey,
  newTaskField,
  openEditor,
  ribbonState,
  sidebar,
  signedInPage,
  trashPanel,
  expectGrouping,
} from "./session";

// The command palette and the shortcut sheet in the real app (spec M4a §11.1): ⌘K → type → Enter
// runs a command, a list row reveals the list, a task row opens the editor, the palette over the
// open editor acts on its task and leaves it open, `?` opens the cheat sheet, the Russian layout
// keeps the letter shortcuts and never fires them in a text field, and the top-bar button opens the
// palette on a phone. Every test starts from its own `signedInPage` (a fresh user).

const palette = (page: Page) => page.locator('[data-overlay="palette"]');
const sheet = (page: Page) => page.locator('[data-overlay="shortcuts"]');
const field = (page: Page) => page.getByRole("combobox", { name: "Search or run a command" });
const option = (page: Page, name: RegExp | string) => palette(page).getByRole("option", { name });

async function openPalette(page: Page): Promise<void> {
  await page.keyboard.press(`${await modKey(page)}+k`);
  await expect(palette(page)).toBeVisible();
  await expect(field(page)).toBeFocused();
}

/** A keydown on the focused element (or the body) as the Russian layout produces it: `key` is the Cyrillic letter, `code` the physical key. */
const keydown = (page: Page, key: string, code: string) =>
  page.evaluate(
    ([key, code]) => {
      const target = document.activeElement ?? document.body;
      target.dispatchEvent(new KeyboardEvent("keydown", { key, code, bubbles: true, cancelable: true }));
    },
    [key, code] as const,
  );

test("⌘K, a query and Enter run a command; the palette then lists it under Recent", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await blur(page);
  // Day first, so that "Week view" is a visible change (Week shows more days than Day's one).
  await page.keyboard.press("d");
  await expect.poll(async () => (await ribbonState(page)).days).toBe(1);

  await openPalette(page);
  await field(page).fill("week");
  await expect(option(page, /^Week view/)).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  await expect(palette(page)).toHaveCount(0);
  await expect.poll(async () => (await ribbonState(page)).days).toBeGreaterThan(1);

  // Opened again with an empty query: the last choice is the first thing under "Recent".
  await openPalette(page);
  const recent = palette(page).getByRole("group", { name: "Recent" });
  await expect(recent.getByRole("option").first()).toHaveText(/^\s*Week view/);
  await page.keyboard.press("Escape");
  await expect(palette(page)).toHaveCount(0);
  await page.context().close();
});

test("a list row reveals the list: Priority grouping goes back to List and the list's row is focused", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createList(page, "Gardening");
  await groupBy(page, "Priority");
  await expect(listRow(page, "Gardening")).toHaveCount(0);

  await openPalette(page);
  await field(page).fill("garden");
  const row = palette(page).getByRole("group", { name: "Lists" }).getByRole("option", { name: /^Gardening/ });
  await expect(row).toBeVisible();
  await row.click();
  await expect(palette(page)).toHaveCount(0);
  await expectGrouping(page, "List");
  await expect(listRow(page, "Gardening").getByRole("button", { name: "Gardening", exact: true })).toBeFocused();
  await page.context().close();
});

test("a task row opens the task in the editor", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Renew passport", "Water the plants"]);

  await openPalette(page);
  await field(page).fill("passport");
  const row = palette(page).getByRole("group", { name: "Tasks" }).getByRole("option", { name: /^Renew passport/ });
  await expect(row).toBeVisible();
  await row.click();
  await expect(palette(page)).toHaveCount(0);
  await expect(compactEditor(page).getByRole("textbox", { name: "Task title" })).toHaveValue("Renew passport");
  await page.context().close();
});

test("⌘K over the open compact editor runs Priority: High on its task and the editor stays open", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Gift"]);
  const editor = await openEditor(page, "Gift");
  await expect(editor.getByRole("button", { name: "Priority: None" })).toBeVisible();

  await openPalette(page);
  await expect(editor).toBeVisible(); // the compact editor is not modal: the palette opens over it
  await field(page).fill("priority high");
  await expect(option(page, /^Priority: High/)).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  await expect(palette(page)).toHaveCount(0);
  await expect(editor).toBeVisible();
  await expect(editor.getByRole("button", { name: "Priority: High" })).toBeVisible();
  await page.context().close();
});

test("⌘K over the open full editor (a modal) runs Priority: High on its task and the editor stays open", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Gift"]);
  await openEditor(page, "Gift", "full");
  const editor = page.locator("[data-task-editor]");
  await expect(editor.getByRole("button", { name: "Priority: None" })).toBeVisible();

  await openPalette(page);
  await expect(editor).toBeVisible();
  await field(page).fill("priority high");
  await expect(option(page, /^Priority: High/)).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  await expect(palette(page)).toHaveCount(0);
  await expect(editor).toBeVisible();
  await expect(editor.getByRole("button", { name: "Priority: High" })).toBeVisible();
  // ⌘K is the one key the open full editor lets through: the palette opens and closes again over it.
  await openPalette(page);
  await page.keyboard.press(`${await modKey(page)}+k`);
  await expect(palette(page)).toHaveCount(0);
  await expect(editor).toBeVisible();
  await page.context().close();
});

test("? opens the shortcut sheet; the palette's footer reaches it and ⌘K from it opens the palette", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await blur(page);
  await page.keyboard.press("?");
  await expect(sheet(page)).toBeVisible();
  await expect(sheet(page).getByText("Keyboard shortcuts").first()).toBeVisible();
  await expect(sheet(page).getByText("New task", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(sheet(page)).toHaveCount(0);

  await openPalette(page);
  await palette(page).getByRole("button", { name: /Keyboard shortcuts/ }).click();
  await expect(sheet(page)).toBeVisible();
  await expect(palette(page)).toHaveCount(0);

  await page.keyboard.press(`${await modKey(page)}+k`);
  await expect(palette(page)).toBeVisible();
  await expect(sheet(page)).toHaveCount(0);
  await page.context().close();
});

test("the Russian layout: с (KeyC) starts a new task, and letters typed in a text field run nothing", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Gift"]);
  await blur(page);
  await expect(newTaskField(page)).toHaveCount(0); // no draft yet

  await keydown(page, "с", "KeyC");
  await expect(newTaskField(page)).toBeFocused();

  // In a text field (the sidebar's new-task field, the editor's title) the same keys are text.
  const days = (await ribbonState(page)).days;
  const letters = [["в", "KeyD"], ["ц", "KeyW"], ["ь", "KeyM"], ["с", "KeyC"], ["е", "KeyT"], ["п", "KeyG"], ["ш", "KeyI"]] as const;
  for (const [key, code] of letters) await keydown(page, key, code);
  await page.keyboard.insertText("Купить цветы");
  await expect(newTaskField(page)).toBeFocused();
  await expect(newTaskField(page)).toHaveValue("Купить цветы");
  expect((await ribbonState(page)).days).toBe(days);
  await expect(page).toHaveURL(/\/app\/$/);

  await newTaskField(page).fill("");
  const editor = await openEditor(page, "Gift");
  const title = editor.getByRole("textbox", { name: "Task title" });
  await title.click(); // the open of a titled task leaves focus on its row (owner, 2026-11-18)
  await expect(title).toBeFocused();
  await title.fill("");
  for (const [key, code] of letters) await keydown(page, key, code);
  await page.keyboard.insertText("Сделать цель");
  await expect(title).toHaveValue("Сделать цель");
  await expect(title).toBeFocused();
  expect((await ribbonState(page)).days).toBe(days);
  await expect(editor).toBeVisible();
  await page.context().close();
});

test("on a wide screen the top bar's ⌘K button opens the palette and its gear the settings; the one field that says \"Search\" is the sidebar's", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await expect(page.getByRole("button", { name: "Search or run a command" })).toHaveCount(0);
  await expect(page.getByPlaceholder("Search tasks")).toBeVisible();
  await page.getByRole("button", { name: "Commands and search" }).click();
  await expect(palette(page)).toBeVisible();
  await expect(field(page)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(palette(page)).toHaveCount(0);
  // The gear opens the settings screen (top bar controls 2026-11-30), not the palette; its name carries its key.
  await page.getByRole("banner").getByRole("button", { name: /^Settings/ }).click();
  await expect(page).toHaveURL(/\/app\/settings$/);
  await expect(page.getByRole("dialog", { name: "Settings" })).toBeVisible();
  await expect(palette(page)).toHaveCount(0);
  await page.context().close();
});

test("the top-bar button opens the palette on a 390 px viewport as a full-screen sheet with a Close button", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole("button", { name: "Search or run a command" })).toBeVisible();
  await page.getByRole("button", { name: "Search or run a command" }).click();
  await expect(palette(page)).toBeVisible();
  await expect(field(page)).toBeFocused();
  const box = (await page.locator("[data-overlay=palette]").boundingBox())!;
  expect(box.width).toBeGreaterThanOrEqual(390 - 1);
  expect(box.height).toBeGreaterThanOrEqual(844 - 1);

  await field(page).fill("inbox");
  await expect(option(page, /^Go to Inbox/)).toBeVisible();
  await palette(page).getByRole("button", { name: "Close" }).click();
  await expect(palette(page)).toHaveCount(0);
  await page.context().close();
});

test("a pending g with the window blurred in between starts no sequence: the t does nothing", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await page.locator("body").click({ position: { x: 1, y: 300 } }); // focus on the page

  await page.keyboard.press("g");
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await page.keyboard.press("t");
  await page.waitForTimeout(100);
  await expect(trashPanel(page)).toHaveCount(0);

  // The control: the same two keys without the blur do open the trash.
  await page.keyboard.press("g");
  await page.keyboard.press("t");
  await expect(trashPanel(page)).toBeVisible();
  await page.context().close();
});

test("an open palette closes when the route changes to the settings", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await accountMenu(page, "Settings");
  await expect(page).toHaveURL(/\/app\/settings$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/app\/$/);
  await expect(sidebar(page)).toBeVisible();

  await openPalette(page);
  await page.goForward();
  await expect(page).toHaveURL(/\/app\/settings$/);
  await expect(palette(page)).toHaveCount(0);
  await page.context().close();
});
