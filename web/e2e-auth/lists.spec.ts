import { expect, test, type Page } from "@playwright/test";
import {
  backlogPanel,
  modClick,
  openBacklog,
  openTrash,
  selectionBar,
  trashEntry,
  trashPanel,
  undo,
  taskRow,
  createList,
  createSublist,
  createTasksIn,
  groupBy,
  listRow,
  modKey,
  newTaskField,
  openListMenu,
  openNewTask,
  outline,
  sidebar,
  showLists,
  signedInPage,
  expectGrouping,
} from "./session";

// Lists through the real UI against the real server (spec M2b §5.1–§5.3, §5.6): create, nest,
// rename, colour, delete with its confirmation and undo, the pickers, the target list and the
// per-device view. Every test starts from its own `signedInPage` (a fresh user).

const menu = (page: Page) => page.getByRole("menu");
const blur = (page: Page) => page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

/** The colour of a list's dot and the colour `--pop-<hue>-ink` resolves to, as the browser computes them. */
async function dotAndInk(page: Page, name: string, hue: string) {
  return listRow(page, name)
    .locator(".dot")
    .evaluate((dot, h) => {
      const probe = document.createElement("span");
      probe.style.background = `var(--pop-${h}-ink)`;
      document.body.append(probe);
      const ink = getComputedStyle(probe).backgroundColor;
      probe.remove();
      return { dot: getComputedStyle(dot).backgroundColor, ink };
    }, hue);
}

/** Opens the target group's draft with `c`, checks its placeholder (where a task would go) and closes it again with `Esc`. */
async function expectTarget(page: Page, placeholder: string) {
  const field = await openNewTask(page);
  await expect(field).toHaveAttribute("placeholder", placeholder);
  await field.press("Escape");
  await expect(newTaskField(page)).toHaveCount(0);
}

test("create a list and a sublist, rename, colour; the Inbox menu is the colour group only", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await expectTarget(page, "Add a task to Inbox");

  await createList(page, "Wrk");
  await createSublist(page, "Wrk", "Project X");
  await expect.poll(() => outline(page)).toEqual(["Inbox", "Wrk", "  Project X", "New list"]);

  // Rename from the menu.
  await openListMenu(page, "Wrk");
  await menu(page).getByRole("menuitem", { name: "Rename", exact: true }).click();
  const input = page.getByRole("textbox", { name: "List name" });
  await expect(input).toBeFocused();
  await page.keyboard.type("Work"); // replaces the selected name
  await page.keyboard.press("Enter");
  await expect(listRow(page, "Work")).toBeVisible();
  await expect(listRow(page, "Wrk")).toHaveCount(0);
  await expect(listRow(page, "Work").getByRole("button", { name: "Work", exact: true })).toBeFocused();

  // The menu: its commands, and the Colour line (eight radios, one checked) before Delete.
  await openListMenu(page, "Work");
  await expect(menu(page).getByRole("menuitem")).toHaveText(["Rename", "New sublist", "Move list to…", "Set cover…", "Delete list"]);
  const colours = menu(page).getByRole("group", { name: "Colour" }).getByRole("menuitemradio");
  await expect(colours).toHaveText(["Blue", "Green", "Red", "Orange", "Purple", "Pink", "Amber", "Neutral"]);
  await expect(menu(page).getByRole("menuitemradio")).toHaveCount(8); // every radio is in the group
  await expect(menu(page).locator("[aria-checked=true]")).toHaveCount(1);

  // The new list got a hue of the cycle; Green: the dot changes to its ink and the radio follows.
  await colours.filter({ hasText: "Green" }).click();
  await expect(menu(page)).toHaveCount(0);
  await expect.poll(async () => {
    const { dot, ink } = await dotAndInk(page, "Work", "green");
    return dot === ink;
  }).toBe(true);
  const blue = await dotAndInk(page, "Work", "blue");
  expect(blue.dot).not.toBe(blue.ink);
  await openListMenu(page, "Work");
  await expect(colours.filter({ hasText: "Green" })).toHaveAttribute("aria-checked", "true");
  await expect(menu(page).locator("[aria-checked=true]")).toHaveCount(1);
  await page.keyboard.press("Escape");

  // The Inbox: its cover and Colour only (its cover and colour may change).
  await openListMenu(page, "Inbox");
  await expect(menu(page).getByRole("menuitem")).toHaveText(["Set cover…"]);
  await expect(menu(page).getByRole("menuitemradio")).toHaveCount(8);
  await menu(page).getByRole("menuitemradio", { name: "Red", exact: true }).click();
  await expect.poll(async () => {
    const { dot, ink } = await dotAndInk(page, "Inbox", "red");
    return dot === ink;
  }).toBe(true);
  // Its name only collapses it.
  await listRow(page, "Inbox").getByRole("button", { name: "Inbox", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "List name" })).toHaveCount(0);
  await expect(listRow(page, "Inbox").getByRole("button", { name: "Expand Inbox" })).toBeVisible();
  await page.context().close();
});

test("a task's menu: the quick bar first, the Priority line's radios name the current priority", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Plan"]);
  const title = taskRow(page, "Plan").getByRole("button", { name: "Plan", exact: true });
  const group = menu(page).getByRole("group", { name: "Priority" });

  // The right-click focused the row, so its task is the selection (M4c): the items state the keys
  // that act on it (`aria-keyshortcuts`; the visible hints stay out of the names).
  await title.click({ button: "right" });
  await expect(menu(page)).toMatchAriaSnapshot(`
    - group "Quick actions":
      - menuitem "Complete"
      - menuitem "Duplicate"
    - menuitem "Rename"
    - menuitem "Move to list…"
    - menuitem "Delete task"
  `);
  const radios = group.getByRole("menuitemradio");
  for (const [i, name] of ["Priority: High", "Priority: Medium", "Priority: Low", "Priority: None"].entries()) {
    await expect(radios.nth(i)).toHaveAccessibleName(name);
  }
  await expect(group.getByRole("menuitemradio", { name: "Priority: High" })).toHaveAttribute("aria-keyshortcuts", "1");
  await expect(menu(page).getByRole("menuitemradio")).toHaveCount(4); // every radio is in the group
  await expect(menu(page).getByRole("menuitemradio", { checked: true })).toHaveAccessibleName("Priority: None");
  await group.getByRole("menuitemradio", { name: "Priority: High" }).click();
  await expect(taskRow(page, "Plan").locator("label").first()).toHaveAttribute("style", /--pop-red-ink/);

  await title.click({ button: "right" });
  await expect(menu(page).getByRole("menuitemradio", { checked: true })).toHaveAccessibleName("Priority: High");
  await page.keyboard.press("Escape");
  await page.context().close();
});

test("a draft cancels on Esc and on blur when empty, and creates on blur with a name", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  const draft = page.getByRole("textbox", { name: "New list name" });
  const newList = sidebar(page).getByRole("button", { name: "New list", exact: true });
  const search = sidebar(page).getByRole("searchbox", { name: "Search tasks" }); // another text field to blur to

  await newList.click();
  await expect(draft).toBeFocused();
  await page.keyboard.type("Nope");
  await page.keyboard.press("Escape");
  await expect(draft).toHaveCount(0);
  await expect.poll(() => outline(page)).toEqual(["Inbox", "New list"]);

  await newList.click();
  await expect(draft).toBeFocused();
  await search.click(); // blur with an empty name
  await expect(draft).toHaveCount(0);
  await expect.poll(() => outline(page)).toEqual(["Inbox", "New list"]);

  await newList.click();
  await page.keyboard.type("Kept");
  await search.click(); // blur with a name creates
  await expect(listRow(page, "Kept")).toBeVisible();
  await page.context().close();
});

test("delete a list with a sublist and tasks: the confirmation counts them, ⌘Z brings everything back", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  const mod = await modKey(page);
  await createList(page, "Work");
  await createSublist(page, "Work", "Project X");
  await createTasksIn(page, "Work", ["Plan", "Ship"]);
  await createTasksIn(page, "Project X", ["Spec"]);
  await expect.poll(() => outline(page)).toEqual(["Inbox", "Work", "• Plan", "• Ship", "  Project X", "• Spec", "New list"]);

  await openListMenu(page, "Work");
  await menu(page).getByRole("menuitem", { name: "Delete list", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: 'Delete "Work"?' });
  await expect(dialog).toContainText("1 sublist and 3 tasks");

  // Cancel changes nothing.
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(listRow(page, "Work")).toBeVisible();

  await openListMenu(page, "Work");
  await menu(page).getByRole("menuitem", { name: "Delete list", exact: true }).click();
  await dialog.getByRole("button", { name: "Delete" }).click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => outline(page)).toEqual(["Inbox", "New list"]);
  await expect(page.getByText("List deleted")).toBeVisible();
  // The target was a deleted list: the draft opens in an existing one again.
  await expectTarget(page, "Add a task to Inbox");

  await blur(page);
  await page.keyboard.press(`${mod}+z`);
  await expect.poll(() => outline(page)).toEqual(["Inbox", "Work", "• Plan", "• Ship", "  Project X", "• Spec", "New list"]);
  await page.keyboard.press(`${mod}+Shift+z`);
  await expect.poll(() => outline(page)).toEqual(["Inbox", "New list"]);
  await page.keyboard.press(`${mod}+z`);
  await expect.poll(() => outline(page)).toEqual(["Inbox", "Work", "• Plan", "• Ship", "  Project X", "• Spec", "New list"]);

  // A list with nothing in it goes without a question, and the notice's Undo brings it back.
  await createList(page, "Empty");
  await openListMenu(page, "Empty");
  await menu(page).getByRole("menuitem", { name: "Delete list", exact: true }).click();
  await expect(listRow(page, "Empty")).toHaveCount(0);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(listRow(page, "Empty")).toBeVisible();
  await page.context().close();
});

test("Move list to… and Move to list… use the picker: filter, Enter, and the Top level option", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createList(page, "Alpha");
  await createList(page, "Beta");
  await createSublist(page, "Beta", "Gamma");
  await createTasksIn(page, "Alpha", ["Alpha task"]);

  // A list into another: the picker filters by name, the first match is active, Enter picks it.
  await openListMenu(page, "Alpha");
  await menu(page).getByRole("menuitem", { name: "Move list to…", exact: true }).click();
  const picker = page.getByRole("dialog", { name: "Move list to…" });
  const filter = picker.getByRole("combobox", { name: "Filter lists" });
  await expect(filter).toBeFocused();
  // Alpha itself (and its subtree) cannot be a parent; "Top level" is offered.
  await expect(picker.getByRole("option", { name: "Alpha", exact: true })).toHaveAttribute("aria-disabled", "true");
  await expect(picker.getByRole("option", { name: "Top level" })).toBeVisible();
  await filter.fill("gam");
  await expect(picker.getByRole("option")).toHaveText([/^\s*Gamma\s*Beta\s*$/]);
  await page.keyboard.press("Enter");
  await expect(picker).toHaveCount(0);
  await expect.poll(() => outline(page)).toEqual(["Inbox", "Beta", "  Gamma", "    Alpha", "• Alpha task", "New list"]);

  // And back to the top level.
  await openListMenu(page, "Alpha");
  await menu(page).getByRole("menuitem", { name: "Move list to…", exact: true }).click();
  await picker.getByRole("combobox", { name: "Filter lists" }).fill("top");
  await page.keyboard.press("Enter");
  await expect.poll(() => outline(page)).toEqual(["Inbox", "Beta", "  Gamma", "Alpha", "• Alpha task", "New list"]);

  // A task into a list.
  await createTasksIn(page, "Inbox", ["Buy milk"]);
  await expect(taskRow(page, "Buy milk")).toBeVisible();
  await taskRow(page, "Buy milk").getByRole("button", { name: "Buy milk", exact: true }).click({ button: "right" });
  await menu(page).getByRole("menuitem", { name: "Move to list…", exact: true }).click();
  const taskPicker = page.getByRole("dialog", { name: "Move to list…" });
  await taskPicker.getByRole("combobox", { name: "Filter lists" }).fill("beta");
  await expect(taskPicker.getByRole("option")).toHaveText(["Beta"]);
  await page.keyboard.press("Enter");
  await expect.poll(() => outline(page)).toEqual(["Inbox", "Beta", "• Buy milk", "  Gamma", "Alpha", "• Alpha task", "New list"]);
  await page.context().close();
});

test("the draft's placeholder follows the clicked list and the focused task", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createList(page, "Work");
  await createTasksIn(page, "Work", ["Plan"]);
  await expectTarget(page, "Add a task to Work");

  await listRow(page, "Inbox").getByRole("button", { name: "Collapse Inbox" }).click();
  await expect(listRow(page, "Inbox").getByRole("button", { name: "Expand Inbox" })).toBeVisible();
  await expectTarget(page, "Add a task to Inbox");
  // `c` expands the target's group (spec M4b §8.4), so the collapsed Inbox is open again.
  await expect(listRow(page, "Inbox").getByRole("button", { name: "Collapse Inbox" })).toBeVisible();

  // A click on a list's name (it collapses the list, ADR 0039) sets the target too.
  await listRow(page, "Work").getByRole("button", { name: "Work", exact: true }).click();
  await expect(listRow(page, "Work").getByRole("button", { name: "Expand Work" })).toBeVisible();
  // The draft follows that target: a task typed now lands in Work.
  const field = await openNewTask(page);
  await expect(field).toHaveAttribute("placeholder", "Add a task to Work");
  await page.keyboard.type("Typed into Work");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await expect.poll(() => outline(page)).toEqual(["Inbox", "Work", "• Plan", "• Typed into Work", "New list"]);

  // The target list follows a focused task row as well.
  await createTasksIn(page, "Inbox", ["Inbox task"]);
  await expectTarget(page, "Add a task to Inbox");
  await taskRow(page, "Plan").getByRole("button", { name: "Plan", exact: true }).focus();
  await expectTarget(page, "Add a task to Work");
  await page.context().close();
});

test("the grouping and the collapsed lists survive a reload", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createList(page, "Alpha");
  await createTasksIn(page, "Alpha", ["Inside"]);
  await createList(page, "Beta");
  await listRow(page, "Alpha").getByRole("button", { name: "Collapse Alpha" }).click();
  await expect.poll(() => outline(page)).toEqual(["Inbox", "Alpha", "Beta", "New list"]);

  await page.reload();
  await expect(page.locator("[data-testid=shell]")).toBeVisible();
  await expect(listRow(page, "Beta")).toBeVisible();
  await expect.poll(() => outline(page)).toEqual(["Inbox", "Alpha", "Beta", "New list"]);
  await expect(listRow(page, "Alpha").getByRole("button", { name: "Expand Alpha" })).toHaveAttribute("aria-expanded", "false");

  // Priority mode persists, and the collapsed list is still collapsed once the tree is back.
  await groupBy(page, "Priority");
  await expect(sidebar(page).getByRole("button", { name: /^High/ })).toBeVisible();
  await page.reload();
  await expectGrouping(page, "Priority");
  await expect(sidebar(page).getByRole("button", { name: /^High/ })).toBeVisible();
  await groupBy(page, "List");
  await expect.poll(() => outline(page)).toEqual(["Inbox", "Alpha", "Beta", "New list"]);
  await page.context().close();
});

test("ten nested lists with 200-character names: the deepest row keeps its count and ⋯ on a phone", async ({ browser }) => {
  const { page: desktop } = await signedInPage(browser);
  const context = await browser.newContext({
    baseURL: desktop.url(),
    isMobile: true,
    hasTouch: true,
    viewport: { width: 375, height: 812 },
  });
  await context.addCookies(await desktop.context().cookies());
  const page = await context.newPage();
  await page.goto("/app/");
  await expect(page.locator("[data-testid=shell]")).toBeVisible();
  await expect(sidebar(page).getByRole("status")).toHaveCount(0);
  await showLists(page);

  const name = (i: number) => `L${i} ${"w".repeat(198 - String(i).length)}`;
  expect([...name(10)]).toHaveLength(200);
  const rowOf = (i: number) => listRow(page, name(i));
  const more = (i: number) => page.getByRole("button", { name: `More actions for ${name(i)}`, exact: true });
  const draft = page.getByRole("textbox", { name: "New list name" });

  await sidebar(page).getByRole("button", { name: "New list", exact: true }).tap();
  await draft.fill(name(1));
  await page.keyboard.press("Enter");
  await expect(rowOf(1)).toBeVisible();
  for (let i = 2; i <= 10; i++) {
    await more(i - 1).tap();
    await page.getByRole("menuitem", { name: "New sublist", exact: true }).tap();
    await draft.fill(name(i));
    await page.keyboard.press("Enter");
    await expect(rowOf(i)).toBeVisible();
  }

  // Depth 10 is the limit: no "New sublist" on the deepest list.
  await more(10).tap();
  await expect(page.getByRole("menuitem", { name: "Rename", exact: true })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "New sublist", exact: true })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(menu(page)).toHaveCount(0);

  // A task in the deepest list gives it a count.
  await createTasksIn(page, name(10), ["Deep task"]);
  await expect(taskRow(page, "Deep task")).toBeVisible();

  // Its count and its ⋯ sit inside the viewport (the name is what gives way), and nothing scrolls sideways.
  const deepest = rowOf(10);
  const count = deepest.locator(".count");
  const dots = more(10);
  await expect(count).toHaveText(/^1\s?open$/);
  await expect(dots).toBeVisible();
  for (const el of [count, dots]) {
    const box = (await el.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(375);
  }
  const nameButton = deepest.getByRole("button", { name: name(10), exact: true });
  expect(await nameButton.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true); // truncated
  const nameBox = (await nameButton.boundingBox())!;
  const countBox = (await count.boundingBox())!;
  expect(nameBox.x + nameBox.width).toBeLessThanOrEqual(countBox.x + 1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)).toBe(false);

  await context.close();
  await desktop.context().close();
});

test("ten nested lists with 200-character names on the desktop layout: 32 px row pills, the count fits in the 320 px sidebar", async ({
  browser,
}) => {
  const { page } = await signedInPage(browser);
  await page.setViewportSize({ width: 1280, height: 800 });
  const name = (i: number) => `L${i} ${"w".repeat(198 - String(i).length)}`;
  expect([...name(10)]).toHaveLength(200);
  await createList(page, name(1));
  for (let i = 2; i <= 10; i++) await createSublist(page, name(i - 1), name(i));
  await createTasksIn(page, name(10), ["Deep task"]);
  await expect(taskRow(page, "Deep task")).toBeVisible();

  const side = (await sidebar(page).boundingBox())!;
  expect(side.width).toBe(320);
  const deepest = listRow(page, name(10));
  const count = deepest.locator(".count");
  await expect(count).toHaveText(/^1\s?open$/);
  // A fine pointer has no ⋯ button on the row (the context menu is the way in).
  await expect(deepest.getByRole("button", { name: `More actions for ${name(10)}`, exact: true })).toBeHidden();
  const countBox = (await count.boundingBox())!;
  expect(countBox.x).toBeGreaterThanOrEqual(side.x);
  expect(countBox.x + countBox.width).toBeLessThanOrEqual(side.x + side.width);
  const nameButton = deepest.getByRole("button", { name: name(10), exact: true });
  expect(await nameButton.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true); // truncated: the name gives way
  const nameBox = (await nameButton.boundingBox())!;
  expect(nameBox.x + nameBox.width).toBeLessThanOrEqual(countBox.x + 1);
  // Every row's pill is one fixed 32 px high, the deepest ones and the task row too, in a 34 px
  // slot (the 2 px gap between pills, owner 2026-11-18).
  for (const row of [deepest, listRow(page, name(1)), taskRow(page, "Deep task")]) {
    expect((await row.locator(".row").first().boundingBox())!.height).toBe(32);
    expect((await row.locator("xpath=ancestor-or-self::*[contains(@class, 'slot')][1]").boundingBox())!.height).toBe(34);
  }
  const list = sidebar(page).locator(".list");
  expect(await list.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(false);
  await page.context().close();
});

test("Priority mode: a new task typed with the High group focused lands under High with the High tone", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await groupBy(page, "Priority");
  const high = sidebar(page).locator("[data-key='g:p3']");
  await expect(high).toBeVisible();
  await high.getByRole("button").focus();
  const field = await openNewTask(page);
  await expect(field).toHaveAttribute("placeholder", "Add a High priority task");
  await field.fill("Urgent thing");
  await field.press("Enter");
  await field.press("Escape");
  await expect.poll(() => outline(page)).toEqual(["High 1", "• Urgent thing", "Medium", "Low", "None"]);
  const box = taskRow(page, "Urgent thing").locator("label").first();
  await expect(box).toHaveAttribute("style", /--pop-red-ink/);
  await page.context().close();
});

test("with many rows only a window of them is mounted; a focused row stays; a list created far down is in view", async ({
  browser,
}) => {
  const { page } = await signedInPage(browser);
  await page.setViewportSize({ width: 1000, height: 700 });
  await createList(page, "Work");
  const titles = Array.from({ length: 160 }, (_, i) => `Task ${String(i + 1).padStart(3, "0")}`);
  await createTasksIn(page, "Work", titles);
  const mounted = sidebar(page).locator("[data-key]");
  const scroller = sidebar(page).locator(".list");
  const scrollTo = (top: number) => scroller.evaluate((el, t) => (el.scrollTop = t), top);
  const scrollTop = () => scroller.evaluate((el) => el.scrollTop);

  // 164 rows of 32 px; about one viewport and a buffer each side are mounted, not all of them.
  const count = await mounted.count();
  expect(count).toBeGreaterThan(10);
  expect(count).toBeLessThan(110);

  // The focused title survives being scrolled far out of the window.
  await scrollTo(0);
  await expect(taskRow(page, "Task 001")).toBeVisible();
  await taskRow(page, "Task 001").getByRole("button", { name: "Task 001", exact: true }).focus();
  await scrollTo(100_000);
  await expect(taskRow(page, "Task 160")).toBeVisible();
  await expect(taskRow(page, "Task 002")).toHaveCount(0);
  await expect(taskRow(page, "Task 001")).toHaveCount(1);
  await expect(taskRow(page, "Task 001").getByRole("button", { name: "Task 001", exact: true })).toBeFocused();

  // A sublist made from the row at the top is created at its place far down and scrolled into view.
  await scrollTo(0);
  await expect(taskRow(page, "Task 002")).toBeVisible();
  await openListMenu(page, "Work");
  await menu(page).getByRole("menuitem", { name: "New sublist", exact: true }).click();
  const draft = page.getByRole("textbox", { name: "New list name" });
  await expect(draft).toBeFocused();
  await page.keyboard.type("Far down");
  await page.keyboard.press("Enter");
  const row = listRow(page, "Far down");
  await expect(row).toBeVisible();
  const box = (await row.boundingBox())!;
  const view = (await scroller.boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(view.y);
  expect(box.y + box.height).toBeLessThanOrEqual(view.y + view.height + 1);
  expect(await scrollTop()).toBeGreaterThan(3000);
  await page.context().close();
});

// List multi-selection (ADR 0039): ⌘ / Shift clicks select custom lists; a mouse drag of a member drags the set;
// the bar, `⌫` and the menu delete it. Structure only: `outline` reads each row's `data-depth`.

const nameButton = (page: Page, name: string) => listRow(page, name).getByRole("button", { name, exact: true });
/** The selected list rows (the sidebar's tint; the tasks' own selected rows carry `data-task-id`). */
const selectedLists = (page: Page) => sidebar(page).locator("[data-list-id].selected");
/** The selection bar while it shows (from two items on; it may stay mounted, closed, or not be mounted yet). */
const openBar = (page: Page) => selectionBar(page).and(page.locator(".open"));
const listCount = (page: Page) => selectionBar(page).locator(".count");

test("Shift-click selects a range of lists; a plain click on a name collapses the list and clears the set", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  for (const name of ["A", "B", "C", "D"]) await createList(page, name);

  await modClick(page, nameButton(page, "A")); // the anchor
  await nameButton(page, "C").click({ modifiers: ["Shift"] });
  await expect(selectedLists(page)).toHaveCount(3);
  await expect(listRow(page, "B")).toHaveClass(/selected/);
  await expect(listRow(page, "D")).not.toHaveClass(/selected/);
  await expect(listCount(page)).toHaveText("3 lists");

  // A plain click on a name: the list collapses (it does not rename) and the set clears.
  await nameButton(page, "B").click();
  await expect(listRow(page, "B").getByRole("button", { name: "Expand B" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "List name" })).toHaveCount(0);
  await expect(selectedLists(page)).toHaveCount(0);
  await expect(openBar(page)).toHaveCount(0);
  await page.context().close();
});

test("select two lists with content, ⌫: the question counts them; Delete; the trash shows each; ⌘Z restores both", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createList(page, "Work");
  await createSublist(page, "Work", "Project X");
  await createList(page, "Home");
  await createTasksIn(page, "Work", ["Plan", "Ship"]);
  await createTasksIn(page, "Home", ["Chores"]);
  const before = ["Inbox", "Work", "• Plan", "• Ship", "  Project X", "Home", "• Chores", "New list"];
  await expect.poll(() => outline(page)).toEqual(before);

  await modClick(page, nameButton(page, "Work"));
  await modClick(page, nameButton(page, "Home"));
  await expect(listCount(page)).toHaveText("2 lists");

  await page.keyboard.press("Backspace");
  const dialog = page.getByRole("dialog", { name: "Delete 2 lists?" });
  await expect(dialog).toContainText("1 sublist and 3 tasks");
  await dialog.getByRole("button", { name: "Delete" }).click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => outline(page)).toEqual(["Inbox", "New list"]);
  await expect(page.getByText("2 lists deleted")).toBeVisible();

  await openTrash(page);
  await expect(trashEntry(page, "List “Work”")).toHaveCount(1); // one entry per topmost list
  await expect(trashEntry(page, "List “Home”")).toHaveCount(1);

  // One ⌘Z brings both back.
  await undo(page);
  await expect(trashPanel(page).getByRole("listitem")).toHaveCount(0);
  await trashPanel(page).getByRole("button", { name: "Close trash" }).click();
  await expect.poll(() => outline(page)).toEqual(before);
  await page.context().close();
});

test("Esc clears a list set; ⌘-clicking a task clears it too; opening the backlog does as well", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createList(page, "A");
  await createList(page, "B");
  await createTasksIn(page, "Inbox", ["Task"]);

  await modClick(page, nameButton(page, "A"));
  await modClick(page, nameButton(page, "B"));
  await expect(selectedLists(page)).toHaveCount(2);
  await expect(openBar(page)).toHaveCount(1);
  await expect(listCount(page)).toHaveText("2 lists");
  await page.keyboard.press("Escape");
  await expect(selectedLists(page)).toHaveCount(0);
  await expect(openBar(page)).toHaveCount(0);

  await modClick(page, nameButton(page, "A"));
  await modClick(page, nameButton(page, "B"));
  await expect(selectedLists(page)).toHaveCount(2);
  await modClick(page, taskRow(page, "Task").getByRole("button", { name: "Task", exact: true }));
  await expect(selectedLists(page)).toHaveCount(0); // a task set replaces the list set
  await expect(openBar(page)).toHaveCount(0); // one task: no bar
  await page.keyboard.press("Escape");

  // A panel switch clears it: the backlog is a mode of the right panel.
  await modClick(page, nameButton(page, "A"));
  await modClick(page, nameButton(page, "B"));
  await expect(selectedLists(page)).toHaveCount(2);
  await blur(page);
  await openBacklog(page);
  await backlogPanel(page).getByRole("button", { name: "Close backlog" }).click();
  await expect(listRow(page, "A")).toBeVisible();
  await expect(selectedLists(page)).toHaveCount(0);
  await expect(openBar(page)).toHaveCount(0);
  await page.context().close();
});

test("Collapse all / Expand all folds lists and subtasks, survives reload, works via ⌘K and in Priority mode, and is absent in Backlog", async ({
  browser,
}) => {
  const { page } = await signedInPage(browser);
  await createList(page, "Work");
  await createSublist(page, "Work", "Sub");
  await createTasksIn(page, "Inbox", ["Buy milk"]);
  await createTasksIn(page, "Work", ["Report"]);

  // Add a subtask under Report so we verify tasks with subtasks fold too.
  const report = taskRow(page, "Report");
  await report.hover();
  await report.getByRole("button", { name: "Add subtask to Report" }).click();
  const field = newTaskField(page);
  await field.fill("Step 1");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await expect.poll(() => outline(page)).toEqual(["Inbox", "• Buy milk", "Work", "• Report", "• Step 1", "  Sub", "New list"]);
  await expect(taskRow(page, "Report").getByRole("button", { name: "Collapse Report" })).toBeVisible();

  // Header button folds every list and parent task and flips to "Expand all".
  await sidebar(page).getByRole("button", { name: "Collapse all", exact: true }).click();
  await expect.poll(() => outline(page)).toEqual(["Inbox", "Work", "New list"]);
  await expect(sidebar(page).getByRole("button", { name: "Expand all", exact: true })).toBeVisible();

  // Collapsed state and button state survive a reload.
  await page.reload();
  await expect(page.locator("[data-testid=shell]")).toBeVisible();
  await expect(listRow(page, "Work")).toBeVisible();
  await expect.poll(() => outline(page)).toEqual(["Inbox", "Work", "New list"]);
  await expect(sidebar(page).getByRole("button", { name: "Expand all", exact: true })).toBeVisible();

  // Opening Work by hand reveals Report still collapsed (Step 1 hidden) and returns the button to "Collapse all".
  await listRow(page, "Work").getByRole("button", { name: "Expand Work" }).click();
  await expect.poll(() => outline(page)).toEqual(["Inbox", "Work", "• Report", "  Sub", "New list"]);
  await expect(taskRow(page, "Report").getByRole("button", { name: "Expand Report" })).toBeVisible();
  await expect(sidebar(page).getByRole("button", { name: "Collapse all", exact: true })).toBeVisible();

  // Running "Collapse all" from ⌘K folds everything again.
  await blur(page);
  await page.keyboard.press(`${await modKey(page)}+k`);
  const palette = page.locator('[data-overlay="palette"]');
  await expect(palette).toBeVisible();
  await page.getByRole("combobox", { name: "Search or run a command" }).fill("Collapse all");
  await palette.getByRole("option", { name: "Collapse all" }).click();
  await expect.poll(() => outline(page)).toEqual(["Inbox", "Work", "New list"]);
  await expect(sidebar(page).getByRole("button", { name: "Expand all", exact: true })).toBeVisible();

  // Header "Expand all" opens every list, sublist and subtask.
  await sidebar(page).getByRole("button", { name: "Expand all", exact: true }).click();
  await expect.poll(() => outline(page)).toEqual(["Inbox", "• Buy milk", "Work", "• Report", "• Step 1", "  Sub", "New list"]);
  await expect(taskRow(page, "Report").getByRole("button", { name: "Collapse Report" })).toBeVisible();
  await expect(sidebar(page).getByRole("button", { name: "Collapse all", exact: true })).toBeVisible();

  // Priority mode folds and expands its groups.
  await groupBy(page, "Priority");
  await expect(taskRow(page, "Buy milk")).toBeVisible();
  await sidebar(page).getByRole("button", { name: "Collapse all", exact: true }).click();
  await expect(taskRow(page, "Buy milk")).toHaveCount(0);
  await expect(sidebar(page).getByRole("button", { name: "Expand all", exact: true })).toBeVisible();
  await sidebar(page).getByRole("button", { name: "Expand all", exact: true }).click();
  await expect(taskRow(page, "Buy milk")).toBeVisible();

  // Backlog panel has no Collapse all / Expand all button.
  await blur(page);
  await openBacklog(page);
  await expect(backlogPanel(page).getByRole("button", { name: /^(Collapse|Expand) all$/ })).toHaveCount(0);
  await page.context().close();
});
