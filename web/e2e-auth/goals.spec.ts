import { expect, test, type Page } from "@playwright/test";
import { addDays, blur, calendarControls, card, compactEditor, createAccount, createTimedTasks, listRow, openAccountPage, openTrash, sidebar, todayIso, trashEntry, trashPanel } from "./session";

// Goals through the real app (goals spec §6, §4.4, §8): a goal created from the dialog with "Started earlier?",
// a log that crosses a milestone, a task linked from the editor (its Steps entry and its card mark), a reload,
// delete and restore from the Trash, and the same goal on the user's second device. The card mark is checked in Day
// view: a week column at 1280 px is narrower than the card's minimum width for the mark (`Card.svelte`).

const TITLE = "50,000 YouTube subscribers";
const VALUE_25100 = /25\D?100/;

const goalRow = (page: Page) => sidebar(page).getByRole("button", { name: new RegExp(`^${TITLE}`) });
const goalPage = (page: Page) => page.getByRole("region", { name: TITLE });
const steps = (page: Page) => goalPage(page).getByRole("region", { name: "Steps" });
const step = (page: Page, task: string) => steps(page).getByRole("button", { name: task, exact: true });
// A timed task lives on the calendar, not in the Inbox's rows: its card opens the compact editor.
const openCard = async (page: Page, task: string) => {
  await card(page, task).getByRole("button", { name: new RegExp(`^${task}`) }).click();
  const editor = compactEditor(page);
  await expect(editor.getByRole("textbox", { name: "Task title" })).toHaveValue(task);
  return editor;
};
const goalMark = (page: Page, task: string) => card(page, task).getByRole("button", { name: `Goal: ${TITLE}` });
/** The steps' titles in the page's order. */
const stepOrder = (page: Page) => steps(page).locator("[data-task-id] [data-drag-handle]").allTextContents();
/** A mouse drag from `task`'s step title to the point `f` of the way down `to`'s box, in steps (the drag's threshold). */
const dragStep = async (page: Page, task: string, to: { boundingBox(): Promise<{ x: number; y: number; width: number; height: number } | null> }, f: number) => {
  const a = (await step(page, task).boundingBox())!;
  const b = (await to.boundingBox())!;
  await page.mouse.move(a.x + 10, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + 40, b.y + b.height * f, { steps: 12 });
  await page.mouse.up();
};

test("a goal: create with a start, log past a milestone, link a task, reload, delete and restore, a second device", async ({ browser }) => {
  const account = await createAccount();
  const page = await openAccountPage(browser, account);

  // Create: 20,000 thirty days ago, 24,000 now, the target 50,000; the milestone 25,000 is suggested.
  const today = await todayIso(page);
  await sidebar(page).getByRole("button", { name: "Add a goal" }).click();
  const dialog = page.getByRole("dialog", { name: "New goal" });
  await dialog.getByRole("textbox", { name: "What do you want to reach?" }).fill(TITLE);
  await dialog.getByRole("textbox", { name: "Where you are now" }).fill("24000");
  await dialog.getByRole("textbox", { name: "Target" }).fill("50000");
  await dialog.getByRole("button", { name: "Started earlier?" }).click();
  await dialog.getByLabel("Started on").fill(addDays(today, -30));
  await dialog.getByRole("textbox", { name: "Value then" }).fill("20000");
  await dialog.getByRole("button", { name: "Unit" }).click();
  await dialog.getByRole("button", { name: "subscribers", exact: true }).click();
  await dialog.getByRole("button", { name: /milestone/i }).click();
  await expect(dialog.getByRole("button", { name: "Remove 25k" })).toBeVisible();
  await page.keyboard.press("Escape");
  await dialog.getByRole("button", { name: "Create goal" }).click();
  await expect(dialog).toHaveCount(0);

  // The page opens on the new goal: log 25,100, past the milestone.
  const view = goalPage(page);
  await expect(view).toBeVisible();
  await view.getByRole("button", { name: "Log progress" }).click();
  await page.getByRole("textbox", { name: "Value" }).fill("25100");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("status", { name: "Celebration" })).toContainText("Milestone reached");
  await expect(view.locator("[data-current]")).toContainText(VALUE_25100);
  // The history is one click under the steps.
  await view.getByRole("button", { name: /^History/ }).click();
  await expect(view.getByRole("list", { name: "Last check-ins" }).locator("[aria-label^='Check-in']")).toHaveCount(1);

  // Link a task from the editor's Goal chip: under Steps, and its card carries the mark.
  await view.getByRole("button", { name: "Back to calendar" }).click();
  await expect(view).toHaveCount(0);
  await blur(page);
  await page.keyboard.press("d");
  await expect(calendarControls(page).getByRole("button", { name: /^Calendar view/ })).toHaveText("Day");
  // The Day view opens on the week's first day; today (the tasks' day) is another day but on a Monday.
  await page.keyboard.press("t");
  await createTimedTasks(page, account.workspaceId, [{ date: today, minute: 10 * 60, dur: 120 }], "Video");
  const task = `Video ${today} #1`;
  let editor = await openCard(page, task);
  await editor.getByRole("button", { name: "Goal: None" }).click();
  await page.getByRole("option", { name: TITLE }).click();
  await expect(editor.getByRole("button", { name: `Goal: ${TITLE}` })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(editor).toHaveCount(0);
  await expect(goalMark(page, task)).toBeVisible();
  await goalRow(page).click();
  await expect(step(page, task)).toBeVisible();
  await view.getByRole("button", { name: "Back to calendar" }).click();

  // Reload: all of it is still there (the Day view too).
  await page.reload();
  await expect(page.locator("[data-testid=shell]")).toBeVisible();
  await expect(goalRow(page)).toBeVisible();
  await expect(goalMark(page, task)).toBeVisible();
  await goalRow(page).click();
  await expect(view.locator("[data-current]")).toContainText(VALUE_25100);
  await expect(step(page, task)).toBeVisible();
  await view.getByRole("button", { name: "Back to calendar" }).click();

  // A second device sees the goal and the check-in.
  const second = await openAccountPage(browser, account);
  await expect(goalRow(second)).toBeVisible();
  await goalRow(second).click();
  await expect(goalPage(second).locator("[data-current]")).toContainText(VALUE_25100);
  await second.context().close();

  // Delete from the row's context menu (a fine pointer has no ⋯ on the row): the goal and the card's mark go; Trash
  // restores both, the task's link is back.
  await goalRow(page).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Delete goal" }).click();
  await expect(goalRow(page)).toHaveCount(0);
  await expect(goalMark(page, task)).toHaveCount(0);
  await openTrash(page);
  await expect(trashEntry(page, `Goal “${TITLE}”`)).toContainText("1 check-in");
  await trashEntry(page, `Goal “${TITLE}”`).getByRole("button", { name: /^Restore / }).click();
  await expect(trashEntry(page, `Goal “${TITLE}”`)).toHaveCount(0);
  // Restore keeps the Trash open (it hides the lists' sidebar); closing it shows the goal back in its section.
  await trashPanel(page).getByRole("button", { name: "Close trash" }).click();
  await expect(goalRow(page)).toBeVisible();
  await expect(goalMark(page, task)).toBeVisible();
  editor = await openCard(page, task);
  await expect(editor.getByRole("button", { name: `Goal: ${TITLE}` })).toBeVisible();
  await page.context().close();
});

test("the steps' field links and creates; the steps keep a dragged order and one dragged to the sidebar leaves the goal, after reloads", async ({ browser }) => {
  const account = await createAccount();
  const page = await openAccountPage(browser, account);
  const today = await todayIso(page);
  // A task that already lives in the user's lists (timed, so on the calendar), found by the search worker's index.
  // Two hours: a shorter card has no room for the goal's mark.
  await createTimedTasks(page, account.workspaceId, [{ date: today, minute: 9 * 60, dur: 120 }], "Thumbnail");
  const existing = `Thumbnail ${today} #1`;

  await sidebar(page).getByRole("button", { name: "Add a goal" }).click();
  const dialog = page.getByRole("dialog", { name: "New goal" });
  await dialog.getByRole("textbox", { name: "What do you want to reach?" }).fill(TITLE);
  await dialog.getByRole("textbox", { name: "Where you are now" }).fill("24000");
  await dialog.getByRole("textbox", { name: "Target" }).fill("50000");
  await dialog.getByRole("button", { name: "Create goal" }).click();
  const view = goalPage(page);
  await expect(view).toBeVisible();

  // Link: the offer comes from the real search; ↓ picks it, Enter links it.
  await steps(page).getByRole("button", { name: "Add a step" }).click();
  const field = steps(page).getByRole("combobox", { name: "New step" });
  await field.fill("thumbn");
  const offer = page.getByRole("option", { name: new RegExp(existing) });
  await expect(offer).toBeVisible();
  await field.press("ArrowDown");
  await expect(offer).toHaveAttribute("aria-selected", "true");
  await field.press("Enter");
  await expect(step(page, existing)).toBeVisible();
  await expect(field).toHaveValue("");
  await expect(page.getByRole("listbox", { name: "Link a task" })).toHaveCount(0);

  // Create: nothing picked, Enter makes a new step.
  await field.fill("Design a new thumbnail style");
  await field.press("Enter");
  await expect(step(page, "Design a new thumbnail style")).toBeVisible();

  // The steps' own order (ADR 0069): the undated new step dragged above the dated one stays there.
  await field.press("Escape");
  await expect.poll(() => stepOrder(page)).toEqual([existing, "Design a new thumbnail style"]);
  await dragStep(page, "Design a new thumbnail style", steps(page).locator(`[data-task-id]`).first(), 0.2);
  await expect.poll(() => stepOrder(page)).toEqual(["Design a new thumbnail style", existing]);

  // Both are the goal's steps after a reload, in that order; the linked task kept its place on the calendar with the
  // goal's mark.
  await page.reload();
  await expect(page.locator("[data-testid=shell]")).toBeVisible();
  await goalRow(page).click();
  await expect.poll(() => stepOrder(page)).toEqual(["Design a new thumbnail style", existing]);

  // A step dragged onto the sidebar's Inbox leaves the goal (it stays in the Inbox); after a reload it is no step.
  await dragStep(page, "Design a new thumbnail style", listRow(page, "Inbox"), 0.5);
  await expect(step(page, "Design a new thumbnail style")).toHaveCount(0);
  await expect(sidebar(page).getByRole("button", { name: "Design a new thumbnail style", exact: true })).toBeVisible();
  await page.reload();
  await expect(page.locator("[data-testid=shell]")).toBeVisible();
  await goalRow(page).click();
  await expect(step(page, existing)).toBeVisible();
  await expect(step(page, "Design a new thumbnail style")).toHaveCount(0);
  await view.getByRole("button", { name: "Back to calendar" }).click();
  await blur(page);
  await page.keyboard.press("d");
  await expect(calendarControls(page).getByRole("button", { name: /^Calendar view/ })).toHaveText("Day");
  // The Day view opens on the week's first day; today (the tasks' day) is another day but on a Monday.
  await page.keyboard.press("t");
  await expect(goalMark(page, existing)).toBeVisible();
  await page.context().close();
});

// A list's goal (ADR 0076): set from the list's menu, the question answered "Link tasks", the list's open task becomes
// a step; a task added to the list afterwards is one at once; both stay steps after a reload.
test("a list's goal: set from its menu, its open task linked, a new task in it a step at once, after a reload", async ({ browser }) => {
  const account = await createAccount();
  const page = await openAccountPage(browser, account);

  await sidebar(page).getByRole("button", { name: "Add a goal" }).click();
  const dialog = page.getByRole("dialog", { name: "New goal" });
  await dialog.getByRole("textbox", { name: "What do you want to reach?" }).fill(TITLE);
  await dialog.getByRole("textbox", { name: "Where you are now" }).fill("24000");
  await dialog.getByRole("textbox", { name: "Target" }).fill("50000");
  await dialog.getByRole("button", { name: "Create goal" }).click();
  await expect(goalPage(page)).toBeVisible();

  await sidebar(page).getByRole("button", { name: "New list", exact: true }).click();
  await page.keyboard.type("Launch");
  await page.keyboard.press("Enter");
  const add = sidebar(page).getByRole("button", { name: "Add task to Launch", exact: true });
  await add.click();
  await page.keyboard.type("Film the trailer");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await expect(listRow(page, "Launch")).toBeVisible();

  await listRow(page, "Launch").getByRole("button", { name: "Launch", exact: true }).click({ button: "right" });
  const goalGroup = page.getByRole("group", { name: "Goal" });
  await expect(goalGroup.getByRole("menuitemradio", { name: "None" })).toHaveAttribute("aria-checked", "true");
  await goalGroup.getByRole("menuitemradio", { name: TITLE }).click();
  await page.getByRole("button", { name: "Link tasks" }).click();
  await expect(step(page, "Film the trailer")).toBeVisible();

  await add.click();
  await page.keyboard.type("Post the trailer");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await expect(step(page, "Post the trailer")).toBeVisible();

  await page.reload();
  await expect(page.locator("[data-testid=shell]")).toBeVisible();
  await goalRow(page).click();
  await expect(step(page, "Film the trailer")).toBeVisible();
  await expect(step(page, "Post the trailer")).toBeVisible();
  await listRow(page, "Launch").getByRole("button", { name: "Launch", exact: true }).click({ button: "right" });
  await expect(page.getByRole("group", { name: "Goal" }).getByRole("menuitemradio", { name: TITLE })).toHaveAttribute("aria-checked", "true");
});

test("goals in the top bar: dragged from the sidebar, set in order, dragged out, the same after a reload", async ({ browser }) => {
  const page = await openAccountPage(browser, await createAccount());
  const create = async (title: string) => {
    await sidebar(page).getByRole("button", { name: /^(Add a goal|New goal)$/ }).first().click();
    const dialog = page.getByRole("dialog", { name: "New goal" });
    await dialog.getByRole("textbox", { name: "What do you want to reach?" }).fill(title);
    await dialog.getByRole("textbox", { name: "Where you are now" }).fill("10");
    await dialog.getByRole("textbox", { name: "Target" }).fill("100");
    await dialog.getByRole("button", { name: "Create goal" }).click();
    await expect(dialog).toHaveCount(0);
    await page.getByRole("region", { name: title }).getByRole("button", { name: "Back to calendar" }).click();
  };
  await create("Read");
  await create("Run");
  const pills = page.getByRole("group", { name: "Pinned goals" }).getByRole("button", { name: /^Goal: / });
  /** The pills' names in the bar's order, once they stand: a change slides them to their places. */
  const titles = () =>
    pills.evaluateAll(async (els) => {
      await Promise.all(els.flatMap((el) => el.parentElement!.getAnimations()).map((a) => a.finished.catch(() => {})));
      return els.map((el) => el.getAttribute("aria-label"));
    });
  // The first goal pins itself.
  await expect.poll(titles).toEqual(["Goal: Read"]);

  const drag = async (from: { x: number; y: number; width: number; height: number }, x: number, y: number) => {
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(x, y, { steps: 15 });
    await page.mouse.up();
  };
  const read = (await pills.first().boundingBox())!;
  await drag((await sidebar(page).getByRole("button", { name: /^Run/ }).boundingBox())!, read.x - 60, read.y + read.height / 2);
  await expect.poll(titles).toEqual(["Goal: Run", "Goal: Read"]);

  const last = (await pills.last().boundingBox())!;
  await drag((await pills.first().boundingBox())!, last.x + last.width + 8, last.y + last.height / 2);
  await expect.poll(titles).toEqual(["Goal: Read", "Goal: Run"]);

  const first = (await pills.first().boundingBox())!;
  await drag(first, first.x, first.y + 300);
  await expect.poll(titles).toEqual(["Goal: Run"]);
  await page.reload();
  await expect.poll(titles).toEqual(["Goal: Run"]);
});
