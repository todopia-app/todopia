import { expect, test, type Page } from "@playwright/test";
import {
  accountMenu,
  addDays,
  backlogPanel,
  backlogRows,
  blur,
  calendarControls,
  card,
  compactEditor,
  createList,
  createTasksIn,
  createTimedTasks,
  fullEditor,
  leftDate,
  listRow,
  modKey,
  newTaskField,
  openBacklog,
  openEditor,
  outline,
  pressKeys,
  seedTasks,
  selectedRow,
  sidebar,
  signedInPage,
  taskRow,
  taskTree,
  todayIso,
} from "./session";

// The selection and the keys on it in the real app (M4c spec §4, §5, §6, §11.1): the one task the
// keyboard acts on, set by a press or by focus and moved by `j` / `k`, and the foundation's keys
// (`x`, `1 2 3 0`, `Enter` / `Space`, `Delete`, `alt+↑ ↓`) as commands on it. Runs in Chromium and in
// WebKit (`auth-webkit`): Safari focuses nothing on a click (spec F3), so the press alone selects.
// Every test starts from its own `signedInPage` (a fresh user).

const field = (page: Page) => sidebar(page).getByRole("searchbox", { name: "Search tasks" });
const palette = (page: Page) => page.locator('[data-overlay="palette"]');
const paletteField = (page: Page) => page.getByRole("combobox", { name: "Search or run a command" });
const completedToggle = (page: Page) => sidebar(page).getByRole("button", { name: /^Completed \(/ });
const titleButton = (page: Page, title: string) => taskRow(page, title).getByRole("button", { name: title, exact: true }).first();
const box = (page: Page, title: string) => taskRow(page, title).getByRole("checkbox").first();

/**
 * Selects a row by a press on its left padding: no control, so no editor opens and, in every browser, no
 * focus moves (Safari would not focus a button either): the press alone selects.
 */
async function press(page: Page, title: string): Promise<void> {
  await taskRow(page, title).click({ position: { x: 3, y: 8 } });
  await expect(selectedRow(page)).toContainText(title);
}

/** The title of the selected sidebar row. */
const selectedTitle = (page: Page) => selectedRow(page).getByRole("button").first().textContent();

/** A keydown on the focused element (or the body) as the Russian layout produces it. */
const keydown = (page: Page, key: string, code: string) =>
  page.evaluate(
    ([key, code]) => {
      const target = document.activeElement ?? document.body;
      target.dispatchEvent(new KeyboardEvent("keydown", { key, code, bubbles: true, cancelable: true }));
    },
    [key, code] as const,
  );

test("a press on a row selects it and x completes it, with no focus needed", { tag: "@smoke" }, async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Alpha", "Beta", "Gamma"]);
  await blur(page);
  await expect(selectedRow(page)).toHaveCount(0);

  await press(page, "Beta");
  await expect(page.locator(":focus")).toHaveCount(0); // the press focused nothing (as in Safari): the selection is not focus
  await pressKeys(page, ["x"]);
  await expect(completedToggle(page)).toHaveText(/Completed \(1\)/);
  await expect.poll(() => taskTree(page)).toEqual(["• Alpha", "• Gamma"]);

  // A press on a row that is not a task clears it: the list row's own press.
  await press(page, "Gamma");
  await listRow(page, "Inbox").click({ position: { x: 3, y: 8 } });
  await expect(selectedRow(page)).toHaveCount(0);
  await pressKeys(page, ["x"]);
  await expect.poll(() => taskTree(page)).toEqual(["• Alpha", "• Gamma"]); // nothing selected: x does nothing
  await page.context().close();
});

test("j and k walk the task rows across two lists and into an open Completed, skipping the list rows", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createList(page, "Work");
  await createTasksIn(page, "Inbox", ["One", "Two"]);
  await createTasksIn(page, "Work", ["Three"]);
  await box(page, "Two").click();
  await completedToggle(page).click();
  await expect.poll(() => outline(page)).toEqual(["Inbox", "• One", "Completed (1)", "• Two", "Work", "• Three", "New list"]);
  await blur(page);

  await pressKeys(page, ["j"]);
  await expect(titleButton(page, "One")).toBeFocused();
  expect(await selectedTitle(page)).toBe("One");
  await pressKeys(page, ["j"]);
  await expect(titleButton(page, "Two")).toBeFocused(); // past the "Completed" toggle, into the open section
  await pressKeys(page, ["j"]);
  await expect(titleButton(page, "Three")).toBeFocused(); // past the "Work" list row
  expect(await selectedTitle(page)).toBe("Three");
  await pressKeys(page, ["j"]);
  await expect(titleButton(page, "Three")).toBeFocused(); // the last task: nothing further
  await pressKeys(page, ["k", "k"]);
  await expect(titleButton(page, "One")).toBeFocused();
  await pressKeys(page, ["k"]);
  await expect(titleButton(page, "One")).toBeFocused(); // the first task: nothing before
  expect(await selectedTitle(page)).toBe("One");
  await page.context().close();
});

test("1 2 3 0 set the priority of the selected task", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Alpha"]);
  await blur(page);
  await press(page, "Alpha");
  const label = taskRow(page, "Alpha").locator("label").first();
  await pressKeys(page, ["1"]);
  await expect(label).toHaveAttribute("style", /--pop-red-ink/); // High
  await pressKeys(page, ["2"]);
  await expect(label).toHaveAttribute("style", /--pop-amber-ink/); // Medium
  await pressKeys(page, ["3"]);
  await expect(label).toHaveAttribute("style", /--pop-blue-ink/); // Low
  await pressKeys(page, ["0"]);
  await expect(label).not.toHaveAttribute("style", /--tone/); // None
  await page.context().close();
});

test("Enter opens the compact editor, Esc closes it, Space opens the full one", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Alpha", "Beta"]);
  await blur(page);
  await pressKeys(page, ["j", "j"]);
  await expect(titleButton(page, "Beta")).toBeFocused();

  await page.keyboard.press("Enter");
  await expect(compactEditor(page).getByRole("textbox", { name: "Task title" })).toHaveValue("Beta");
  await expect(fullEditor(page)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(compactEditor(page)).toHaveCount(0);
  await expect(titleButton(page, "Beta")).toBeFocused();

  await page.keyboard.press("Space");
  await expect(fullEditor(page).getByRole("textbox", { name: "Task title" })).toHaveValue("Beta");
  await expect(compactEditor(page)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(fullEditor(page)).toHaveCount(0);
  await page.context().close();
});

test("Delete trashes the selected task with Undo in the notice and focus lands on the next row", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Alpha", "Beta", "Gamma"]);
  await blur(page);
  await pressKeys(page, ["j", "j"]);
  await expect(titleButton(page, "Beta")).toBeFocused();

  await page.keyboard.press("Delete");
  await expect.poll(() => taskTree(page)).toEqual(["• Alpha", "• Gamma"]);
  await expect(page.getByText("Task deleted")).toBeVisible();
  await expect(titleButton(page, "Gamma")).toBeFocused();
  await expect(selectedRow(page)).toContainText("Gamma"); // focus survival moved the selection with focus

  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => taskTree(page)).toEqual(["• Alpha", "• Beta", "• Gamma"]);
  await page.context().close();
});

test("alt+↓ three times moves a task three places down and one ⌘Z puts it back; alt+↑ on the first changes nothing", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  const mod = await modKey(page);
  await createTasksIn(page, "Inbox", ["A", "B", "C", "D"]);
  await blur(page);
  await pressKeys(page, ["j"]);
  await expect(titleButton(page, "A")).toBeFocused();

  await page.keyboard.press("Alt+ArrowUp"); // the first task: nothing before it
  await expect.poll(() => taskTree(page)).toEqual(["• A", "• B", "• C", "• D"]);
  await pressKeys(page, ["Alt+ArrowDown", "Alt+ArrowDown", "Alt+ArrowDown"]);
  await expect.poll(() => taskTree(page)).toEqual(["• B", "• C", "• D", "• A"]);
  await expect(titleButton(page, "A")).toBeFocused(); // the row moved, and focus with it

  await page.keyboard.press(`${mod}+z`); // one run of alt+↓ is one undo step
  await expect.poll(() => taskTree(page)).toEqual(["• A", "• B", "• C", "• D"]);
  await page.context().close();
});

test("→ and ← collapse and expand a list; ← on a subtask focuses its parent", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createList(page, "Work");
  await createTasksIn(page, "Work", ["Plan", "Ship"]);
  const work = listRow(page, "Work").getByRole("button", { name: "Work", exact: true });

  await work.focus();
  await page.keyboard.press("ArrowLeft"); // expanded: collapses
  await expect.poll(() => outline(page)).toEqual(["Inbox", "Work", "New list"]);
  await page.keyboard.press("ArrowRight"); // collapsed: expands
  await expect.poll(() => outline(page)).toEqual(["Inbox", "Work", "• Plan", "• Ship", "New list"]);
  await page.keyboard.press("ArrowRight"); // expanded: its first child
  await expect(titleButton(page, "Plan")).toBeFocused();

  // A subtask, made through the editor: ← from it goes to its parent task.
  const editor = await openEditor(page, "Plan");
  const add = editor.getByRole("region", { name: /^Subtasks/ }).getByRole("textbox", { name: "Add subtask" });
  await add.click();
  await add.fill("Sub");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await expect(compactEditor(page)).toHaveCount(0);
  await expect.poll(() => taskTree(page)).toEqual(["• Plan ▾", "  • Sub", "• Ship"]);
  await titleButton(page, "Sub").focus();
  await page.keyboard.press("ArrowLeft");
  await expect(titleButton(page, "Plan")).toBeFocused();
  await page.context().close();
});

test("⌘K with a selected row offers Priority: High with the hint 1, and choosing it sets it", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  const mod = await modKey(page);
  await createTasksIn(page, "Inbox", ["Alpha", "Beta"]);
  await blur(page);
  await press(page, "Beta");

  await page.keyboard.press(`${mod}+k`);
  await expect(palette(page)).toBeVisible();
  await paletteField(page).fill("priority");
  const high = palette(page).getByRole("option", { name: /^Priority: High/ });
  await expect(high).toBeVisible();
  await expect(high.locator("kbd")).toHaveText("1");
  await high.click();
  await expect(palette(page)).toHaveCount(0);
  await expect(taskRow(page, "Beta").locator("label").first()).toHaveAttribute("style", /--pop-red-ink/);
  await expect(taskRow(page, "Alpha").locator("label").first()).not.toHaveAttribute("style", /--tone/);
  await page.context().close();
});

test("a task opened from the palette while another row is selected becomes the selection: x acts on it", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  const mod = await modKey(page);
  await createTasksIn(page, "Inbox", ["Alpha", "Beta"]);
  await blur(page);
  await press(page, "Alpha");

  await page.keyboard.press(`${mod}+k`);
  await expect(palette(page)).toBeVisible();
  await paletteField(page).fill("Beta");
  await palette(page).getByRole("group", { name: "Tasks" }).getByRole("option", { name: /^Beta/ }).click();
  await expect(compactEditor(page).getByRole("textbox", { name: "Task title" })).toHaveValue("Beta");
  await expect(selectedRow(page)).toContainText("Beta"); // adopted by the open
  await blur(page); // focus off the editor's title field, the editor stays open
  await expect(compactEditor(page)).toBeVisible();

  await pressKeys(page, ["x"]);
  await expect(completedToggle(page)).toHaveText(/Completed \(1\)/);
  await expect.poll(() => taskTree(page)).toEqual(["• Alpha"]); // Beta went, Alpha did not
  await page.context().close();
});

test("j with the compact editor open moves the selection and the editor to the next task; j j moves twice and renames nothing", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Alpha", "Beta", "Gamma"]);
  const editor = await openEditor(page, "Alpha");
  await titleButton(page, "Alpha").focus(); // focus off the editor's field; the popover stays open
  await expect(editor).toBeVisible();

  await pressKeys(page, ["j"]);
  // The editor re-targets (A11) but leaves focus on the stepped row, so the next j keeps walking.
  await expect(compactEditor(page).getByRole("textbox", { name: "Task title" })).toHaveValue("Beta");
  await expect(selectedRow(page)).toContainText("Beta");
  await expect(titleButton(page, "Beta")).toBeFocused();

  await pressKeys(page, ["j"]);
  await expect(compactEditor(page).getByRole("textbox", { name: "Task title" })).toHaveValue("Gamma");
  await expect(selectedRow(page)).toContainText("Gamma");
  await expect(titleButton(page, "Gamma")).toBeFocused();
  await expect.poll(() => taskTree(page)).toEqual(["• Alpha", "• Beta", "• Gamma"]); // nothing renamed
  await page.context().close();
});

test("x in the Russian layout completes the selected task", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Alpha", "Beta"]);
  await blur(page);
  await press(page, "Alpha");
  await keydown(page, "ч", "KeyX");
  await expect(completedToggle(page)).toHaveText(/Completed \(1\)/);
  await expect.poll(() => taskTree(page)).toEqual(["• Beta"]);
  await page.context().close();
});

test("jx1 typed in the search field and in a task draft only types, with a task selected by the open editor", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Alpha"]);
  // The open editor is the subject: a key that leaked out of a field would act on Alpha.
  await openEditor(page, "Alpha");
  await field(page).focus();
  await page.keyboard.type("jx1");
  await expect(field(page)).toHaveValue("jx1");
  await expect(compactEditor(page)).toBeVisible();
  await field(page).fill("");
  await page.keyboard.press("Escape");
  await expect(page.getByText("Completed")).toHaveCount(0);
  await expect(taskRow(page, "Alpha").locator("label").first()).not.toHaveAttribute("style", /--tone/);

  await titleButton(page, "Alpha").focus();
  await page.keyboard.press("c");
  const draft = newTaskField(page);
  await expect(draft).toBeFocused();
  await page.keyboard.type("jx1");
  await expect(draft).toHaveValue("jx1");
  await expect(completedToggle(page)).toHaveCount(0);
  await expect(taskRow(page, "Alpha").locator("label").first()).not.toHaveAttribute("style", /--tone/);
  await page.context().close();
});

test("j walks the search results", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Garden shed", "Garden hose", "Tax return"]);
  const results = sidebar(page).getByRole("list", { name: "Search results" });
  // A query asked in the first frames after the tasks were created can miss the last of them (the
  // index takes the documents a frame later): ask again until both are in.
  await expect(async () => {
    await field(page).fill("");
    await field(page).fill("garden");
    await expect(results.locator("[data-task-id]")).toHaveCount(2, { timeout: 1500 });
  }).toPass();
  await field(page).press("ArrowDown"); // into the first result
  const first = results.locator("[data-task-id]").first();
  const second = results.locator("[data-task-id]").nth(1);
  await expect(first.getByRole("button").first()).toBeFocused();

  await pressKeys(page, ["j"]);
  await expect(second.getByRole("button").first()).toBeFocused();
  await expect(second).toHaveClass(/selected/);
  await pressKeys(page, ["k"]);
  await expect(first).toHaveClass(/selected/);
  await expect(second).not.toHaveClass(/selected/);
  await page.context().close();
});

test("a second context deleting the selected task clears the tint, and x then does nothing", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Alpha", "Beta"]);
  await blur(page);
  await press(page, "Alpha");

  // The user's other device: the same session, another page.
  const other = await page.context().newPage();
  await other.goto("/app/");
  await expect(sidebar(other).getByRole("status")).toHaveCount(0);
  await taskRow(other, "Alpha").hover();
  await taskRow(other, "Alpha").getByRole("button", { name: "Delete Alpha", exact: true }).click();
  await expect(taskRow(other, "Alpha")).toHaveCount(0);

  await expect.poll(() => taskTree(page)).toEqual(["• Beta"]);
  await expect(selectedRow(page)).toHaveCount(0);
  await pressKeys(page, ["x"]);
  await expect(completedToggle(page)).toHaveCount(0);
  await expect.poll(() => taskTree(page)).toEqual(["• Beta"]);
  await page.context().close();
});

test("a route change clears the selection", async ({ browser }) => {
  // (An engine change, a sign-out and in, is not covered here: it costs an auth round trip and a
  // second bootstrap for what the same effect covers, and `Shell`'s unit-level clear is by the engine.)
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Alpha", "Beta"]);
  await blur(page);
  await press(page, "Alpha");

  await accountMenu(page, "Settings");
  await expect(page).toHaveURL(/\/app\/settings$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/app\/$/);
  await expect(taskRow(page, "Alpha")).toBeVisible();
  await expect(selectedRow(page)).toHaveCount(0);
  await blur(page);
  await pressKeys(page, ["x"]);
  await expect(completedToggle(page)).toHaveCount(0);
  await page.context().close();
});

test("holding x toggles once: the auto-repeat is not a second press", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  const mod = await modKey(page);
  await createTasksIn(page, "Inbox", ["Alpha", "Beta"]);
  await blur(page);
  await press(page, "Alpha");

  // Four keydowns, the last three auto-repeats (Playwright marks a key pressed again without a keyup
  // as a repeat): an even count, so toggling on each would leave the task open.
  for (let i = 0; i < 4; i++) await page.keyboard.down("x");
  await page.keyboard.up("x");
  await expect(completedToggle(page)).toHaveText(/Completed \(1\)/);
  await expect.poll(() => taskTree(page)).toEqual(["• Beta"]);

  await page.keyboard.press(`${mod}+z`); // one step
  await expect.poll(() => taskTree(page)).toEqual(["• Alpha", "• Beta"]);
  await page.context().close();
});

test("Enter and Space on a focused control that is not a task item keep their own action and open no task", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createList(page, "Work");
  await createTasksIn(page, "Work", ["Plan"]);
  await createTasksIn(page, "Inbox", ["Alpha", "Beta"]);
  await box(page, "Beta").click(); // a Completed section to toggle
  await expect(completedToggle(page)).toBeVisible();
  await blur(page);

  // A selected task is the subject while focus is on the calendar's toolbar (outside every surface):
  // "Today" must still be a button, not "open the selection".
  await press(page, "Alpha");
  const today = calendarControls(page).getByRole("button", { name: "Today", exact: true });
  const next = page.getByRole("button", { name: "Next period" });
  await expect.poll(() => leftDate(page)).toBeDefined();
  const home = (await leftDate(page))!;
  await next.click();
  await expect.poll(() => leftDate(page)).toBe(addDays(home, 7));
  await today.focus();
  await page.keyboard.press("Enter");
  await expect.poll(() => leftDate(page)).toBe(home); // Today's own click ran
  await expect(compactEditor(page)).toHaveCount(0);
  await expect(fullEditor(page)).toHaveCount(0);
  await expect(selectedRow(page)).toContainText("Alpha"); // the toolbar is outside the surfaces: the selection stays

  await next.click();
  await expect.poll(() => leftDate(page)).toBe(addDays(home, 7));
  await today.focus();
  await page.keyboard.press("Space");
  await expect.poll(() => leftDate(page)).toBe(home);
  await expect(compactEditor(page)).toHaveCount(0);
  await expect(fullEditor(page)).toHaveCount(0);

  // The open editor is a subject too, and a list row's controls (which clear the selection by taking
  // focus) must keep Enter and Space: a collapse chevron, the "Completed" toggle.
  await openEditor(page, "Alpha");
  await listRow(page, "Work").getByRole("button", { name: "Collapse Work" }).focus();
  await page.keyboard.press("Enter");
  await expect.poll(() => outline(page)).not.toContain("• Plan");
  await listRow(page, "Work").getByRole("button", { name: "Expand Work" }).focus();
  await page.keyboard.press("Space");
  await expect.poll(() => outline(page)).toContain("• Plan");
  await completedToggle(page).focus();
  await page.keyboard.press("Enter");
  await expect(completedToggle(page)).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Space");
  await expect(completedToggle(page)).toHaveAttribute("aria-expanded", "false");
  await page.context().close();
});

test("on a 390 px viewport j selects in the lists pane, and with the calendar pane shown x no longer acts on the sidebar row", async ({
  browser,
}) => {
  const { page: desktop } = await signedInPage(browser);
  await createTasksIn(desktop, "Inbox", ["Alpha", "Beta"]);
  const context = await browser.newContext({ baseURL: desktop.url(), viewport: { width: 390, height: 844 } });
  await context.addCookies(await desktop.context().cookies());
  const phone = await context.newPage();
  await phone.goto("/app/");
  await expect(phone.locator("[data-testid=shell]")).toBeVisible();
  await expect(taskRow(phone, "Alpha")).toBeVisible();
  const panes = phone.getByRole("radiogroup", { name: "Pane" });

  await blur(phone);
  await pressKeys(phone, ["j"]);
  await expect(selectedRow(phone)).toContainText("Alpha");

  await panes.getByRole("radio", { name: "Calendar" }).click();
  await expect(sidebar(phone)).toBeHidden();
  await blur(phone);
  await pressKeys(phone, ["x"]); // the selected row is in the hidden pane: no subject
  await panes.getByRole("radio", { name: "Lists" }).click();
  await expect(sidebar(phone)).toBeVisible();
  await expect(completedToggle(phone)).toHaveCount(0);
  await expect(taskRow(phone, "Alpha")).toBeVisible();
  await context.close();
  await desktop.context().close();
});

test("j and k keep a selected row mounted far from the viewport and carry on from it", async ({ browser }) => {
  const { page, workspaceId } = await signedInPage(browser);
  const titles = await seedTasks(page, workspaceId, 200);
  await expect(page.locator('[data-sync="synced"]')).toBeAttached();
  await blur(page);
  await pressKeys(page, ["j"]);
  const first = await selectedTitle(page);
  expect(first).toBe(titles[0]);
  for (let i = 0; i < 60; i++) await page.keyboard.press("j"); // far below the first window
  await expect.poll(() => selectedTitle(page)).toBe(titles[60]);
  await expect(titleButton(page, titles[60]!)).toBeFocused();
  await page.context().close();
});

test("shift+j twice from a selected row selects three rows; j collapses to the next one", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Alpha", "Beta", "Gamma", "Delta", "Epsilon"]);
  await blur(page);

  await pressKeys(page, ["j", "Shift+J", "Shift+J"]);
  await expect(titleButton(page, "Gamma")).toBeFocused(); // the stepped item is the primary and takes focus
  // The set is what `x` acts on: three tasks complete in one go.
  await pressKeys(page, ["x"]);
  await expect(completedToggle(page)).toHaveText(/Completed \(3\)/);
  await expect.poll(() => taskTree(page)).toEqual(["• Delta", "• Epsilon"]);
  await page.context().close();
});

test("j after shift+j collapses the set to the next single row", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Alpha", "Beta", "Gamma", "Delta", "Epsilon"]);
  await blur(page);

  await pressKeys(page, ["j", "Shift+J", "j"]);
  await expect(titleButton(page, "Gamma")).toBeFocused();
  await expect(selectedRow(page)).toHaveCount(1);
  await pressKeys(page, ["x"]);
  await expect(completedToggle(page)).toHaveText(/Completed \(1\)/); // only Gamma: the set had collapsed
  await expect.poll(() => taskTree(page)).toEqual(["• Alpha", "• Beta", "• Delta", "• Epsilon"]);
  await page.context().close();
});

test("shift+k twice from the third row selects it and the two rows above", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Alpha", "Beta", "Gamma", "Delta"]);
  await blur(page);

  await pressKeys(page, ["j", "j", "j", "Shift+K", "Shift+K"]);
  await expect(titleButton(page, "Alpha")).toBeFocused();
  await pressKeys(page, ["x"]);
  await expect(completedToggle(page)).toHaveText(/Completed \(3\)/);
  await expect.poll(() => taskTree(page)).toEqual(["• Delta"]);
  await page.context().close();
});

test("with a multi-set Esc clears it before it closes the backlog", async ({ browser }) => {
  const { page, workspaceId } = await signedInPage(browser);
  const titles = await seedTasks(page, workspaceId, 3, { backlog: 1 });
  await expect.poll(async () => (await page.getByRole("button", { name: "More", exact: true }).count()) > 0).toBe(true);
  await blur(page);
  await openBacklog(page);
  await expect(backlogRows(page)).toHaveCount(3);
  const selected = backlogPanel(page).locator("[data-task-id].selected");
  await pressKeys(page, ["j", "Shift+J"]);
  await expect(selected).toHaveCount(2); // every row of the set is tinted (spec §4.4)
  await expect(backlogRows(page).nth(1)).toHaveClass(/selected/);
  await expect(backlogPanel(page).getByRole("button", { name: titles[1]!, exact: true })).toBeFocused();

  await pressKeys(page, ["Escape"]);
  await expect(backlogPanel(page)).toBeVisible(); // the set went first
  await expect(selected).toHaveCount(0);
  await pressKeys(page, ["Escape"]);
  await expect(backlogPanel(page)).toHaveCount(0); // a second Esc closes the panel as before
  await page.context().close();
});

test("shift+j with the compact editor open closes it and extends the set: x completes both", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Alpha", "Beta", "Gamma"]);
  await openEditor(page, "Alpha");
  await titleButton(page, "Alpha").focus(); // focus off the editor's field; the popover stays open
  await pressKeys(page, ["Shift+J"]);
  await expect(compactEditor(page)).toHaveCount(0); // closed, not re-targeted: that would collapse the set
  await expect(titleButton(page, "Beta")).toBeFocused();

  await pressKeys(page, ["x"]);
  await expect(completedToggle(page)).toHaveText(/Completed \(2\)/);
  await expect.poll(() => taskTree(page)).toEqual(["• Gamma"]);
  await page.context().close();
});

test("Esc with the compact editor open closes the editor and keeps a single selection", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Alpha", "Beta"]);
  await openEditor(page, "Alpha");
  await titleButton(page, "Alpha").focus();
  await pressKeys(page, ["j"]); // the editor follows j
  await expect(compactEditor(page).getByRole("textbox", { name: "Task title" })).toHaveValue("Beta");

  await pressKeys(page, ["Escape"]);
  await expect(compactEditor(page)).toHaveCount(0);
  await expect(selectedRow(page)).toContainText("Beta"); // Esc closed the editor and cleared nothing
  await page.context().close();
});

test("Esc in the search field is the field's own, with a set made just before", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Alpha", "Beta", "Gamma"]);
  await blur(page);
  await pressKeys(page, ["j", "Shift+J"]);
  await expect(selectedRow(page)).toHaveText(["Alpha", "Beta"]); // the set: every row of it is tinted (spec §4.4)

  // Focus in the field drops the set already (M4c: a focus off the task items clears the selection); the
  // key then reaches the field, whose `Esc` empties the query. `selection.clear` never takes it (keymap
  // text-field guard, unit-tested).
  await field(page).focus();
  await page.keyboard.type("al");
  await expect(field(page)).toHaveValue("al");
  await page.keyboard.press("Escape");
  await expect(field(page)).toHaveValue("");
  await expect(taskRow(page, "Beta")).toBeVisible();
  await page.context().close();
});

test("a panel switch (g b) removes the set's sidebar items and keeps its calendar items (R12)", async ({ browser }) => {
  const { page, workspaceId } = await signedInPage(browser);
  const [first, second] = await seedTasks(page, workspaceId, 2);
  const date = await todayIso(page);
  await createTimedTasks(page, workspaceId, [{ date, minute: 600, dur: 60 }], "Card");
  const mod = await modKey(page);
  await expect(card(page, "Card")).toBeVisible();
  await expect(titleButton(page, first!)).toBeVisible();
  await blur(page);
  await titleButton(page, first!).click({ modifiers: [mod] });
  await titleButton(page, second!).click({ modifiers: [mod] });
  await card(page, "Card").locator("[data-task-open]").click({ modifiers: [mod] });
  await expect(card(page, "Card")).toHaveClass(/in-set/); // a set of three: the card is outlined with the rows

  await openBacklog(page); // the sidebar rows are gone; the panel's header takes the focus, which must not clear the set
  await blur(page);
  await expect(card(page, "Card")).not.toHaveClass(/done/);
  await pressKeys(page, ["x"]); // the card alone is the selection now
  await expect(card(page, "Card")).toHaveClass(/done/);
  await pressKeys(page, ["g", "b"]); // back to the lists
  await expect(backlogPanel(page)).toHaveCount(0);
  // Only the card was completed: Completed counts it alone (a done scheduled task is listed there, the hide-scheduled
  // filter leaves Completed unfiltered), and the two rows are still open.
  await expect(completedToggle(page)).toHaveText(/Completed \(1\)/);
  await expect(taskRow(page, first!)).toBeVisible();
  await expect(taskRow(page, second!)).toBeVisible();
  await expect(taskRow(page, first!).getByRole("checkbox")).not.toBeChecked();
  await expect(taskRow(page, second!).getByRole("checkbox")).not.toBeChecked();
  await page.context().close();
});
