import { expect, test, type Locator, type Page } from "@playwright/test";
import { blur, compactEditor, createList, createTasksIn, fullEditor, holdSync, listRow, modKey, openEditor, outline, signedInPage, taskRow } from "./session";

// The task editor through the real app (spec M2c §6.2–§6.5, §10.1): opening and closing in both
// sizes, the title / priority / list chips, the description's persistence, its undo steps and its
// outbox cost (one mutation per 1 s pause). Subtasks: subtasks.spec.ts; tags: tags.spec.ts; the
// what opening it and typing cost: work.spec.ts.

const titleButton = (page: Page, title: string) => taskRow(page, title).getByRole("button", { name: title, exact: true });
const description = (editor: Locator) => editor.getByRole("textbox", { name: "Description" });
const syncState = (page: Page) => page.locator("[data-sync]");
/** The outbox count the top bar carries (`data-pending`). */
const pending = async (page: Page) => Number((await syncState(page).getAttribute("data-pending")) ?? 0);

/** The checklist items of a description as they render: text and checked state. */
const checklist = (editor: Locator) =>
  description(editor)
    .locator("li[data-checked]")
    .evaluateAll((items) =>
      items.map((li) => ({ text: li.querySelector("div")?.textContent ?? "", checked: li.getAttribute("data-checked") === "true" })),
    );

test("text typed in the description and left within the 1 s pause survives a reload (engine hide hook, ADR 0010)", { tag: "@smoke" }, async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Gift"]);
  await taskRow(page, "Gift").getByRole("button", { name: "Gift", exact: true }).click();
  const description = page.getByRole("dialog", { name: "Gift" }).getByRole("textbox", { name: "Description" });
  await description.click();
  await page.keyboard.type("Remember the card");
  // Well within the 1 s pause: no timer save ran, so only the hide hook's save on pagehide can
  // have written the text.
  await page.reload();

  await expect(page.locator("[data-testid=shell]")).toBeVisible();
  await taskRow(page, "Gift").getByRole("button", { name: "Gift", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Gift" }).getByRole("textbox", { name: "Description" })).toHaveText("Remember the card");
  await page.context().close();
});

test("offline: text typed in the description survives an immediate reload (hide-time persistence, ADR 0010 amendment)", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Gift"]);
  await expect(page.locator('[data-sync="synced"]')).toBeAttached(); // the task is on the server
  // From here on the text can only come back from IndexedDB: nothing reaches the server.
  await holdSync(page);
  await page.reload();
  await taskRow(page, "Gift").getByRole("button", { name: "Gift", exact: true }).click();
  const description = page.getByRole("dialog", { name: "Gift" }).getByRole("textbox", { name: "Description" });
  await description.click();
  await page.keyboard.type("Remember the card");
  // At once: only the hide hook's save, written by the engine's hide-time persistence, can survive.
  await page.reload();

  await expect(page.locator("[data-testid=shell]")).toBeVisible();
  await taskRow(page, "Gift").getByRole("button", { name: "Gift", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Gift" }).getByRole("textbox", { name: "Description" })).toHaveText("Remember the card");
  await page.context().close();
});

test("a click on a titled task opens the compact editor without focusing its title; ⌫ then deletes the task", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Gift", "Card"]);

  const compact = await openEditor(page, "Gift");
  await expect(compact.getByRole("textbox", { name: "Task title" })).toHaveValue("Gift");
  await expect(compact.getByRole("textbox", { name: "Task title" })).not.toBeFocused();
  await page.keyboard.press("Backspace");
  await expect(compactEditor(page)).toHaveCount(0);
  await expect(taskRow(page, "Gift")).toHaveCount(0);
  await expect(taskRow(page, "Card")).toBeVisible();
  await page.context().close();
});

test("a click opens the compact editor, a double click and ⤢ the full one; Esc closes and focus returns to the row", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Gift", "Card"]);

  const compact = await openEditor(page, "Gift");
  await expect(fullEditor(page)).toHaveCount(0);
  await expect(compact.getByRole("textbox", { name: "Task title" })).toHaveValue("Gift");
  await page.keyboard.press("Escape");
  await expect(compactEditor(page)).toHaveCount(0);
  await expect(titleButton(page, "Gift")).toBeFocused();

  // A double click on the title opens it full: a modal dialog named by the title, no compact one.
  const full = await openEditor(page, "Card", "full");
  await expect(compactEditor(page)).toHaveCount(0);
  await expect(page.getByRole("dialog", { name: "Card" })).toBeVisible();
  await expect(full.getByRole("button", { name: "Expand" })).toHaveCount(0); // full has no ⤢
  await page.keyboard.press("Escape");
  await expect(fullEditor(page)).toHaveCount(0);
  await expect(titleButton(page, "Card")).toBeFocused();

  // ⤢ turns the compact editor into the full one, on the same task.
  await openEditor(page, "Gift");
  await compactEditor(page).getByRole("button", { name: "Expand" }).click();
  await expect(compactEditor(page)).toHaveCount(0);
  await expect(fullEditor(page).getByRole("textbox", { name: "Task title" })).toHaveValue("Gift");
  await expect(fullEditor(page).getByRole("button", { name: "Close" })).toHaveCount(0); // a wide screen has no ×
  await page.mouse.click(4, 4); // beside the dialog
  await expect(fullEditor(page)).toHaveCount(0);
  await expect(titleButton(page, "Gift")).toBeFocused();
  await page.context().close();
});

test("the editor's title, priority and list chips change the task, and the sidebar follows", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createList(page, "Work");
  await createTasksIn(page, "Inbox", ["Gift"]);

  const editor = await openEditor(page, "Gift");
  const title = editor.getByRole("textbox", { name: "Task title" });
  await title.fill("Birthday gift");
  await title.press("Enter"); // commits; the editor stays open
  await expect(taskRow(page, "Birthday gift")).toBeVisible();
  await expect(taskRow(page, "Gift")).toHaveCount(0);
  await expect(editor).toBeVisible();

  await editor.getByRole("button", { name: "Priority: None" }).click();
  await page.getByRole("menuitemradio", { name: "Priority: High" }).click();
  await expect(editor.getByRole("button", { name: "Priority: High" })).toBeVisible();
  await expect(taskRow(page, "Birthday gift").locator("label").first()).toHaveAttribute("style", /--pop-red-ink/);

  await editor.getByRole("button", { name: "List: Inbox" }).click();
  await page.getByRole("combobox", { name: "Filter lists…" }).fill("work");
  await page.keyboard.press("Enter");
  await expect(editor.getByRole("button", { name: "List: Work" })).toBeVisible();
  await expect.poll(() => outline(page)).toEqual(["Inbox", "Work", "• Birthday gift", "New list"]);
  await expect(listRow(page, "Work").locator(".count")).toHaveText(/^1\s?open$/);
  await page.context().close();
});

test("a checklist written with the / menu renders the same after a reload, checked states included", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Shopping"]);
  let editor = await openEditor(page, "Shopping");
  await description(editor).click();
  await page.keyboard.type("Things to buy");
  await page.keyboard.press("Enter");
  await page.keyboard.type("/check");
  await expect(page.getByRole("listbox", { name: "Insert block" }).getByRole("option")).toHaveText(["Checklist"]);
  await page.keyboard.press("Enter");
  for (const [i, item] of ["Milk", "Eggs", "Bread"].entries()) {
    await page.keyboard.type(item);
    if (i < 2) await page.keyboard.press("Enter");
  }
  await editor.getByRole("checkbox", { name: /Task item checkbox for Eggs/ }).check();
  const before = await checklist(editor);
  expect(before).toEqual([
    { text: "Milk", checked: false },
    { text: "Eggs", checked: true },
    { text: "Bread", checked: false },
  ]);
  const textBefore = await description(editor).innerText();
  await page.keyboard.press("Escape"); // flushes the description
  await expect(page.locator('[data-sync="synced"]')).toBeAttached();

  await page.reload();
  await expect(page.locator("[data-testid=shell]")).toBeVisible();
  editor = await openEditor(page, "Shopping");
  await expect.poll(() => checklist(editor)).toEqual(before);
  expect(await description(editor).innerText()).toBe(textBefore);
  await page.context().close();
});

test("bullet and numbered lists show their markers; a folded heading stays folded after a reload, on this device only", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Trip"]);
  let editor = await openEditor(page, "Trip");
  await description(editor).click();
  // Markdown typed as is: the input rules make the heading and the lists.
  await page.keyboard.type("## Pack\n- socks\nshirts\n\n1. passport\ntickets\n\n");
  await page.keyboard.type("## Plan\nFly out on Friday");
  const markers = () =>
    description(editor)
      .locator("li")
      .evaluateAll((items) => items.map((li) => `${li.textContent}:${getComputedStyle(li).listStyleType}`));
  expect(await markers()).toEqual(["socks:disc", "shirts:disc", "passport:decimal", "tickets:decimal"]);

  const pack = description(editor).getByRole("heading", { name: /Pack/ });
  await pack.hover();
  await pack.getByRole("button", { name: "Collapse section" }).click();
  await expect(description(editor).getByText("socks")).toBeHidden();
  await expect(description(editor).getByText("Fly out on Friday")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator('[data-sync="synced"]')).toBeAttached();

  await page.reload();
  await expect(page.locator("[data-testid=shell]")).toBeVisible();
  editor = await openEditor(page, "Trip");
  await expect(description(editor).getByRole("heading", { name: /Pack/ })).toBeVisible();
  await expect(description(editor).getByText("socks")).toBeHidden();
  await expect(description(editor).getByText("passport")).toBeHidden();
  await expect(description(editor).getByText("Fly out on Friday")).toBeVisible();
  // The fold is a view: the description itself is unchanged.
  await description(editor).getByRole("heading", { name: /Pack/ }).getByRole("button", { name: "Expand section" }).click();
  await expect(description(editor).getByText("socks")).toBeVisible();
  await page.context().close();
});

/** The cells of a description's tables as they render, row by row. */
const tableCells = (editor: Locator) =>
  description(editor)
    .locator("tr")
    .evaluateAll((rows) => rows.map((tr) => [...tr.children].map((c) => `${c.tagName.toLowerCase()}:${c.textContent ?? ""}`)));

test("a table written with the / menu and Tab persists when the editor closes and after a reload", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Week plan"]);
  let editor = await openEditor(page, "Week plan");
  await description(editor).click();
  await page.keyboard.type("/table");
  await expect(page.getByRole("listbox", { name: "Insert block" }).getByRole("option")).toHaveText(["Table"]);
  await page.keyboard.press("Enter");
  await expect(description(editor).locator("th")).toHaveCount(3);
  // The caret starts in the first header cell; Tab moves on, row by row, inside the field.
  for (const [i, text] of ["Day", "Task", "Done", "Mon", "Write | edit"].entries()) {
    if (i > 0) await page.keyboard.press("Tab");
    await page.keyboard.type(text);
  }
  await expect(description(editor)).toBeFocused();
  expect(await tableCells(editor)).toEqual([
    ["th:Day", "th:Task", "th:Done"],
    ["td:Mon", "td:Write | edit", "td:"],
    ["td:", "td:", "td:"],
  ]);

  // The visible controls (the table-controls amendments): the grips of the caret's (or the hovered)
  // cell with their menus, and the "+" strip at the table's bottom edge.
  await editor.getByRole("button", { name: "Column actions" }).click();
  await editor.getByRole("menu").getByRole("menuitem", { name: "Add column right" }).click();
  await expect(description(editor)).toBeFocused();
  await editor.getByRole("button", { name: "Add row", exact: true }).click();
  await page.keyboard.type("Tue");
  await description(editor).locator("tr").nth(2).locator("td").first().click();
  await editor.getByRole("button", { name: "Row actions" }).click();
  await editor.getByRole("menu").getByRole("menuitem", { name: "Delete row" }).click();
  await expect(editor.getByRole("menu")).toBeHidden();
  const expected = [
    ["th:Day", "th:Task", "th:", "th:Done"],
    ["td:Mon", "td:Write | edit", "td:", "td:"],
    ["td:Tue", "td:", "td:", "td:"],
  ];
  expect(await tableCells(editor)).toEqual(expected);
  // Out of the table at the end: ↓ in the last row goes into the paragraph after it.
  await description(editor).locator("td", { hasText: "Tue" }).click();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.type("After the table");
  const after = description(editor).locator(":scope > p", { hasText: "After the table" });
  await expect(after).toBeVisible();
  await page.keyboard.press("Escape"); // flushes the description and closes the editor
  await expect(editor).toBeHidden();

  editor = await openEditor(page, "Week plan");
  await expect.poll(() => tableCells(editor)).toEqual(expected);
  await expect(description(editor).locator(":scope > p", { hasText: "After the table" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator('[data-sync="synced"]')).toBeAttached();

  await page.reload();
  await expect(page.locator("[data-testid=shell]")).toBeVisible();
  editor = await openEditor(page, "Week plan");
  await expect.poll(() => tableCells(editor)).toEqual(expected);
  await page.context().close();
});

test("one opening of the editor is one undo step, however many 1 s pauses its typing had", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  const mod = await modKey(page);
  await createTasksIn(page, "Inbox", ["Gift"]);

  let editor = await openEditor(page, "Gift");
  await description(editor).click();
  await page.keyboard.type("Base");
  await page.keyboard.press("Escape");
  await expect(compactEditor(page)).toHaveCount(0);

  // A second opening: three bursts, each followed by a pause that saves (the timed behaviour under
  // test), so the opening writes the description three times.
  editor = await openEditor(page, "Gift");
  await description(editor).click();
  await page.keyboard.press("End");
  await page.clock.install();
  for (const word of [" one", " two", " three"]) {
    await page.keyboard.type(word);
    await page.clock.runFor(1300);
  }
  await expect(description(editor)).toHaveText("Base one two three");
  await page.keyboard.press("Escape");
  await expect(compactEditor(page)).toHaveCount(0);

  await blur(page);
  await page.keyboard.press(`${mod}+z`);
  editor = await openEditor(page, "Gift");
  await expect(description(editor)).toHaveText("Base"); // one press undid the whole opening
  await page.keyboard.press("Escape");
  await blur(page);
  await page.keyboard.press(`${mod}+z`); // and the first opening is its own step
  editor = await openEditor(page, "Gift");
  await expect(description(editor)).toHaveText("");
  await page.context().close();
});

test("⌘Z and ⇧⌘Z inside the full editor undo and redo the app's last change (spec §6.5)", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  const mod = await modKey(page);
  await createTasksIn(page, "Inbox", ["Gift"]);

  const editor = await openEditor(page, "Gift", "full");
  await editor.getByRole("button", { name: "Add tag" }).click();
  await editor.getByRole("combobox", { name: "Add tag" }).fill("home");
  await page.keyboard.press("Enter");
  const remove = editor.getByRole("button", { name: "Remove tag home" });
  await expect(remove).toBeVisible();
  await remove.click();
  await expect(remove).toHaveCount(0);

  // The × took its button away: the focus moved to the tag field's + (inside the editor, not a
  // text field), so the keys reach the editor, as a user's next ⌘Z would.
  await expect(editor.getByRole("button", { name: "Add tag" })).toBeFocused();
  await page.keyboard.press(`${mod}+z`);
  await expect(remove).toBeVisible();
  await page.keyboard.press(`${mod}+Shift+z`);
  await expect(remove).toHaveCount(0);
  await page.context().close();
});

test("typing costs the outbox one mutation per 1 s pause, not one per keystroke", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Gift"]);
  await expect(page.locator('[data-sync="synced"]')).toBeAttached();
  const editor = await openEditor(page, "Gift");
  // The browser goes offline: the open socket stops carrying frames, so every mutation stays in
  // the outbox and the top bar counts it (`data-pending`; `holdSync` would show
  // "connecting", which never drains).
  await page.context().setOffline(true);
  const base = await pending(page);
  await page.clock.install();

  // A burst of 44 keystrokes, then the pause: exactly one mutation, and nothing more by itself.
  await description(editor).click();
  await page.keyboard.type("The quick brown fox jumps over the lazy dog.");
  await expect(syncState(page)).toHaveAttribute("data-pending", String(base + 1));
  await page.clock.runFor(10_000);
  expect(await pending(page)).toBe(base + 1);

  // A second burst in the same opening, after another pause: exactly one more (the outbox does not
  // merge; the one undo step per session is the runner's coalescing, not the outbox's).
  await page.keyboard.type(" And then it ran away.");
  await expect(syncState(page)).toHaveAttribute("data-pending", String(base + 2));
  await page.clock.runFor(10_000);
  expect(await pending(page)).toBe(base + 2);
  await page.context().close();
});

test("text highlights (==…==, TickTick =={#hex}…== and selection toolbar) paint, persist across reload and are searchable", async ({
  browser,
}) => {
  const { page } = await signedInPage(browser);
  const mod = await modKey(page);
  await createTasksIn(page, "Inbox", ["Quotes"]);

  const editor = await openEditor(page, "Quotes", "full");
  const desc = description(editor);
  await desc.click();
  await page.keyboard.type("=={#ffe500}Anton Gladkov== and ==key idea== plus target");

  const marks = desc.locator("mark");
  await expect(marks).toHaveCount(2);
  await expect(marks.nth(0)).toHaveText("Anton Gladkov");
  await expect(marks.nth(0)).toHaveAttribute("data-color", "#ffe500");
  await expect(marks.nth(1)).toHaveText("key idea");
  const bg = await marks.nth(0).evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(bg).not.toBe("rgba(0, 0, 0, 0)");

  // Select "target" and apply a blue highlight via the floating toolbar.
  await desc.evaluate((el) => {
    const p = el.querySelector("p")!;
    const last = p.lastChild!;
    const text = last.textContent ?? "";
    const start = text.indexOf("target");
    const r = document.createRange();
    r.setStart(last, start);
    r.setEnd(last, start + "target".length);
    const s = window.getSelection()!;
    s.removeAllRanges();
    s.addRange(r);
  });
  await expect(page.getByRole("toolbar", { name: "Text formatting" })).toBeVisible();
  await page.getByRole("button", { name: "Highlight color" }).click();
  await page.getByRole("button", { name: "Highlight Blue" }).click();
  await expect(marks).toHaveCount(3);
  await expect(marks.nth(2)).toHaveText("target");
  await expect(marks.nth(2)).toHaveAttribute("data-color", "#4da6ff");

  await page.keyboard.press("Escape"); // dismisses toolbar
  await page.keyboard.press("Escape"); // closes editor and flushes
  await expect(fullEditor(page)).toHaveCount(0);
  await expect(page.locator('[data-sync="synced"]')).toBeAttached();

  // Reload and verify highlights survive sync + IndexedDB verbatim.
  await page.reload();
  await expect(page.locator("[data-testid=shell]")).toBeVisible();
  const reopened = await openEditor(page, "Quotes", "full");
  const reloadedMarks = description(reopened).locator("mark");
  await expect(reloadedMarks).toHaveCount(3);
  await expect(reloadedMarks.nth(0)).toHaveText("Anton Gladkov");
  await expect(reloadedMarks.nth(0)).toHaveAttribute("data-color", "#ffe500");
  await expect(reloadedMarks.nth(1)).toHaveText("key idea");
  await expect(reloadedMarks.nth(2)).toHaveText("target");
  await expect(reloadedMarks.nth(2)).toHaveAttribute("data-color", "#4da6ff");
  await page.keyboard.press("Escape");

  // Search strips highlight markers (`=={#ffe500}...==`) so "Anton Gladkov" matches cleanly.
  await page.keyboard.press(`${mod}+f`);
  await page.getByRole("searchbox", { name: "Search tasks" }).fill("Anton Gladkov");
  await expect(taskRow(page, "Quotes")).toBeVisible();
  await page.context().close();
});
