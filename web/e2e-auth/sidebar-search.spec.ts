import { expect, test, type Page } from "@playwright/test";
import {
  accountMenu,
  addDays,
  blur,
  calendar,
  card,
  compactEditor,
  createTasksIn,
  dayColumn,
  frame,
  leftDate,
  modKey,
  newTaskField,
  openEditor,
  ribbon,
  ribbonState,
  seedTasks,
  seededTag,
  seededTitle,
  sidebar,
  signedInPage,
  taskRow,
} from "./session";

// The sidebar's search in the real app (spec M4b §7, §11.1): `⌘F` focuses the field, typing swaps the
// lists for the results and `Esc` brings them back, `↓` / `Enter` open a result, `#tag` filters and an
// unknown tag says so, a description-only match shows its snippet, a subtask names its parent, a
// checkbox keeps the result in place, a result drags onto the calendar, `c` clears the search and
// opens the draft, and letters of the Russian layout typed in the field run no shortcut. Every test
// starts from its own `signedInPage` (a fresh user).

const field = (page: Page) => sidebar(page).getByRole("searchbox", { name: "Search tasks" });
const results = (page: Page) => sidebar(page).getByRole("list", { name: "Search results" });
/** The result rows (`listitem`s with a task; the "Completed" toggle and the footer are listitems too). */
const resultTasks = (page: Page) => results(page).locator("[data-task-id]");
const inboxRow = (page: Page) => sidebar(page).getByRole("button", { name: "Inbox", exact: true });

test("⌘F focuses the field, from the home page, from the settings and on a 390 px viewport", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  const mod = await modKey(page);
  await blur(page);
  await expect(field(page)).not.toBeFocused();
  await page.keyboard.press(`${mod}+f`);
  await expect(field(page)).toBeFocused();
  await expect(sidebar(page).getByRole("button", { name: "Clear search" })).toHaveCount(0); // empty: the ⌘F hint shows instead

  // From the settings: home first, then the field.
  await accountMenu(page, "Settings");
  await expect(page).toHaveURL(/\/app\/settings$/);
  await expect(page.getByRole("dialog", { name: "Settings" })).toBeVisible(); // over the planner, focus inside it
  await page.keyboard.press(`${mod}+f`);
  await expect(page).toHaveURL(/\/app\/$/);
  await expect(field(page)).toBeFocused();

  // One pane at a time under 768 px: ⌘F from the calendar pane shows the lists pane.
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
  await phone.keyboard.press(`${mod}+f`);
  await expect(paneSwitch.getByRole("radio", { name: "Lists" })).toBeChecked();
  await expect(sidebar(phone)).toBeVisible();
  await expect(field(phone)).toBeFocused();
  await narrow.close();
  await page.context().close();
});

test("typing replaces the lists by the results, Esc brings them back and a second Esc blurs the field", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Garden shed", "Water plants", "Tax return"]);
  await expect(inboxRow(page)).toBeVisible();

  await field(page).click();
  await field(page).fill("garden");
  await expect(results(page)).toBeVisible();
  await expect(resultTasks(page)).toHaveCount(1);
  await expect(resultTasks(page).getByRole("button", { name: "Garden shed", exact: true })).toBeVisible();
  await expect(inboxRow(page)).toBeHidden(); // the lists are replaced (the tree is mounted but hidden)
  await expect(sidebar(page).getByRole("button", { name: "Clear search" })).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(field(page)).toHaveValue("");
  await expect(field(page)).toBeFocused(); // the first Esc clears and keeps the focus
  await expect(results(page)).toHaveCount(0);
  await expect(inboxRow(page)).toBeVisible();
  await expect(taskRow(page, "Water plants")).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(field(page)).not.toBeFocused();

  // The clear button does the same and gives the focus back to the field.
  await field(page).fill("tax");
  await expect(resultTasks(page)).toHaveCount(1);
  await sidebar(page).getByRole("button", { name: "Clear search" }).click();
  await expect(field(page)).toHaveValue("");
  await expect(field(page)).toBeFocused();
  await expect(results(page)).toHaveCount(0);
  await page.context().close();
});

test("↓ then Enter opens the compact editor on the result; Enter in the field opens the first one; Esc in a result goes back to the field", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Renew passport", "Renew licence", "Water plants"]);

  await field(page).click();
  await field(page).fill("renew");
  await expect(resultTasks(page)).toHaveCount(2);
  const first = resultTasks(page).first();
  const firstTitle = (await first.getByRole("button", { name: /^Renew / }).textContent())!.trim();

  await page.keyboard.press("ArrowDown");
  await expect(first.getByRole("button", { name: firstTitle, exact: true })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(resultTasks(page).nth(1).getByRole("button", { name: /^Renew / })).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(first.getByRole("button", { name: firstTitle, exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
  const editor = compactEditor(page);
  await expect(editor.getByRole("textbox", { name: "Task title" })).toHaveValue(firstTitle);
  await page.keyboard.press("Escape");
  await expect(editor).toHaveCount(0);

  // Esc on a result: the field, the query kept.
  await first.getByRole("button", { name: firstTitle, exact: true }).focus();
  await page.keyboard.press("Escape");
  await expect(field(page)).toBeFocused();
  await expect(field(page)).toHaveValue("renew");
  await expect(results(page)).toBeVisible();

  // Enter in the field opens the first result without leaving it.
  await page.keyboard.press("Enter");
  await expect(editor.getByRole("textbox", { name: "Task title" })).toHaveValue(firstTitle);
  await page.keyboard.press("Escape");
  await expect(editor).toHaveCount(0);
  await page.context().close();
});

test("#tag filters the results; an unknown tag says so; a title word narrows a tag's tasks", async ({ browser }) => {
  const { page, workspaceId } = await signedInPage(browser);
  // Ten tasks over three tags: task i has tag i % 3 (`seedtag00..02`).
  await seedTasks(page, workspaceId, 10, { tags: 3 });
  await expect(taskRow(page, seededTitle(9))).toBeVisible({ timeout: 15_000 });

  await field(page).click();
  await field(page).fill(`#${seededTag(1)}`);
  await expect(results(page)).toBeVisible();
  await expect(resultTasks(page)).toHaveCount(3); // tasks 1, 4, 7
  for (const i of [1, 4, 7]) await expect(resultTasks(page).filter({ hasText: seededTitle(i) })).toHaveCount(1);
  await expect(sidebar(page).locator(".chip")).toHaveText(`#${seededTag(1)}`); // the tag's chip

  // A prefix matches every tag that starts with it (OR within a token).
  await field(page).fill("#seedtag0");
  await expect(resultTasks(page)).toHaveCount(10);

  // A tag and a word: AND. Only task 1 (tag 1) has "report" in its title.
  await field(page).fill(`#${seededTag(1)} report`);
  await expect(resultTasks(page)).toHaveCount(1);
  await expect(resultTasks(page).first()).toContainText(seededTitle(1));
  await field(page).fill(`#${seededTag(0)} report`);
  await expect(sidebar(page).getByRole("status").filter({ hasText: /^No tasks match/ })).toBeVisible();
  await expect(resultTasks(page)).toHaveCount(0);

  await field(page).fill("#nope");
  await expect(sidebar(page).getByRole("status").filter({ hasText: "No tag matches #nope" })).toBeVisible();
  await expect(resultTasks(page)).toHaveCount(0);

  await field(page).fill("zzzqqq");
  await expect(sidebar(page).getByRole("status").filter({ hasText: "No tasks match “zzzqqq”" })).toBeVisible();
  await page.context().close();
});

test("a match in the description only shows its snippet with the term marked", async ({ browser }) => {
  const { page, workspaceId } = await signedInPage(browser);
  // Task 0 of the seed has "Notes on dentist: check it before Friday." as its description; no title of tasks 0..4 has the word.
  await seedTasks(page, workspaceId, 5);
  await expect(taskRow(page, seededTitle(4))).toBeVisible({ timeout: 15_000 });

  await field(page).click();
  await field(page).fill("dentist");
  await expect(resultTasks(page)).toHaveCount(1);
  const row = resultTasks(page).first();
  await expect(row.getByRole("button", { name: seededTitle(0), exact: true })).toBeVisible();
  await expect(row).toContainText("Notes on dentist");
  await expect(row.locator("mark")).toHaveText("dentist");
  await page.context().close();
});

test("a subtask's result says which task it is in", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Trip"]);
  const editor = await openEditor(page, "Trip");
  const add = editor.getByRole("region", { name: /^Subtasks/ }).getByRole("textbox", { name: "Add subtask" });
  await add.click();
  await add.fill("Book flights");
  await page.keyboard.press("Enter");
  await expect(editor.getByRole("region", { name: /^Subtasks/ }).getByRole("button", { name: "Book flights", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(editor).toHaveCount(0);

  await field(page).click();
  await field(page).fill("flights");
  await expect(resultTasks(page)).toHaveCount(1);
  await expect(resultTasks(page).first()).toContainText("Inbox");
  await expect(resultTasks(page).first()).toContainText("in Trip");
  await page.context().close();
});

test("checking a result completes the task and keeps the row in place", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Alpha one", "Alpha two", "Alpha three"]);

  await field(page).click();
  await field(page).fill("alpha");
  await expect(resultTasks(page)).toHaveCount(3);
  const titles = async () => resultTasks(page).locator("button[data-drag-handle]").allTextContents();
  const before = await titles();
  expect(before).toHaveLength(3);
  const target = before[1]!;

  await resultTasks(page).filter({ hasText: target }).getByRole("checkbox", { name: `Complete ${target}` }).click();
  await expect(resultTasks(page).filter({ hasText: target }).getByRole("checkbox", { name: `Mark ${target} as not done` })).toBeChecked();
  await expect(resultTasks(page)).toHaveCount(3); // still listed
  expect(await titles()).toEqual(before); // and in the same place

  // The row's checkbox is the same command everywhere: clearing the search shows it done in the list.
  await sidebar(page).getByRole("button", { name: "Clear search" }).click();
  await expect(taskRow(page, target)).toHaveCount(0);
  await expect(sidebar(page).getByRole("button", { name: /^Completed \(1\)/ })).toBeVisible();
  await page.context().close();
});

test("dragging a result onto the calendar schedules the task", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Moveable one", "Other"]);
  const left = (await leftDate(page))!;
  await ribbon(page).evaluate((el) => (el.scrollTop = 480)); // 08:00 at the top, 1 px a minute
  await frame(page);

  await field(page).click();
  await field(page).fill("moveable");
  const row = resultTasks(page).first();
  await expect(row.getByRole("button", { name: "Moveable one", exact: true })).toBeVisible();

  const from = (await row.boundingBox())!;
  const column = (await dayColumn(page, addDays(left, 1)).boundingBox())!;
  await page.mouse.move(from.x + 90, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + 93, from.y + from.height / 2 + 6, { steps: 2 });
  await page.mouse.move(column.x + column.width / 2, column.y + 300, { steps: 10 });
  await frame(page);
  // The grid may have scrolled under the pointer while it travelled: aim again from the column's box now.
  const now = (await dayColumn(page, addDays(left, 1)).boundingBox())!;
  await page.mouse.move(now.x + now.width / 2, now.y + 610, { steps: 4 }); // 10:10 floors to 10:00
  await frame(page);
  await expect(ribbon(page).locator(".ghost")).toHaveCount(1);
  await expect(ribbon(page).locator(".ghost")).toContainText("10:00");
  await page.mouse.up();

  const placed = dayColumn(page, addDays(left, 1)).locator(".card").filter({ hasText: "Moveable one" });
  await expect(placed).toHaveCount(1, { timeout: 10_000 });
  await expect.poll(() => placed.evaluate((el) => (el as HTMLElement).style.getPropertyValue("--start-min"))).toBe("600");
  await expect(card(page, "Other")).toHaveCount(0);
  await expect(calendar(page)).toBeVisible();
  await expect(results(page)).toBeVisible(); // the search stays
  await expect(row).toBeVisible();
  await page.context().close();
});

test("c while the results show clears the search and opens the draft", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Garden shed", "Water plants"]);

  await field(page).click();
  await field(page).fill("garden");
  await expect(resultTasks(page)).toHaveCount(1);
  await page.keyboard.press("ArrowDown"); // out of the field, onto the first result's title (not a text field)
  await expect(resultTasks(page).first().getByRole("button", { name: "Garden shed", exact: true })).toBeFocused();
  await page.keyboard.press("c");

  await expect(field(page)).toHaveValue("");
  await expect(results(page)).toHaveCount(0);
  await expect(newTaskField(page)).toBeFocused();
  await expect(newTaskField(page)).toHaveAttribute("placeholder", "Add a task to Inbox");
  await newTaskField(page).fill("Fresh task");
  await page.keyboard.press("Enter");
  await expect(taskRow(page, "Fresh task")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.context().close();
});

test("the Russian layout: letters typed in the search field are text and run no shortcut", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Купить цветы"]);
  const days = (await ribbonState(page)).days;

  await field(page).click();
  const letters = [["в", "KeyD"], ["ц", "KeyW"], ["ь", "KeyM"], ["с", "KeyC"], ["е", "KeyT"], ["п", "KeyG"], ["ш", "KeyI"]] as const;
  for (const [key, code] of letters) {
    await page.evaluate(
      ([key, code]) => document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, code, bubbles: true, cancelable: true })),
      [key, code] as const,
    );
  }
  await page.keyboard.insertText("цветы");
  await expect(field(page)).toBeFocused();
  await expect(field(page)).toHaveValue("цветы");
  await expect(newTaskField(page)).toHaveCount(0); // `с` (KeyC) did not start a task
  await expect(page).toHaveURL(/\/app\/$/);
  expect((await ribbonState(page)).days).toBe(days);
  await expect(resultTasks(page).getByRole("button", { name: "Купить цветы", exact: true })).toBeVisible();
  await page.context().close();
});
