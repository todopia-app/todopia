import { expect, test, type Locator, type Page } from "@playwright/test";
import { uuidv7 } from "../src/lib/core/id";
import { keyBetween } from "../src/lib/core/order";
import { loadUuid5 } from "../src/lib/core/uuid5-chunk";
import { HUES } from "../src/lib/model/list";
import { createTag } from "../src/lib/model/tag";
import { createTask } from "../src/lib/model/task";
import { addTag } from "../src/lib/model/task-tag";
import { description, images, newContext, sendFiles, storedIds } from "./attachments-helpers";
import { routeUnsplashImages } from "./fake-unsplash";
import {
  addDays,
  altDrag,
  blur,
  calendar,
  card,
  createList,
  createTasksIn,
  createTimedTasks,
  dayColumn,
  focusCard,
  frame,
  fullEditor,
  groupBy,
  inboxListId,
  leftDate,
  listRow,
  modClick,
  modKey,
  openEditor,
  outline,
  pushMutations,
  ribbon,
  seededCover,
  selectedCount,
  sidebar,
  signedInPage,
  taskRow,
  taskTree,
  undo,
  withAlt,
} from "./session";

// Duplicate tasks through the real app and server (spec 2026-11-19 §12), in Chromium (`auth`) and WebKit (`auth-webkit`): ⌘D
// on a task with subtasks, a tag, a cover and a picture, then a reload (bootstrap from the server); ⌘D then ⌘Z; ⌘D on a
// calendar card; ⌥-drag of a card to another day and of two selected rows into another list; the bookmark shortcut left
// alone when ⌘D is not handled; ⌘D in the editor with a title being typed.

const box = async (l: Locator) => (await l.boundingBox())!;
const titleButton = (page: Page, title: string) => taskRow(page, title).getByRole("button", { name: title, exact: true }).first();

/** Selects a sidebar row by a press on its left padding (opens nothing). */
async function selectRow(page: Page, row: Locator): Promise<void> {
  await blur(page);
  await row.first().click({ position: { x: 3, y: 8 } });
}

/** The rows of the task "Pack": once it has attachments its row's name ends in ", has attachments", which `taskRow` (an exact name) does not find. */
const packs = (page: Page) => sidebar(page).locator("[data-task-id]").filter({ hasText: "Pack" });

// A link's id is a UUIDv5, a lazy chunk in the app (`core/uuid5-chunk`): the seeds below build links in Node.
test.beforeAll(() => loadUuid5());

const rowIds = (page: Page, rows: Locator) => rows.evaluateAll((rows) => rows.map((r) => r.getAttribute("data-task-id")!));

/** What a row's `::before` paints (the cover photo of a row, `covers.spec.ts`). */
const coverOf = (row: Locator) => row.locator(".row").evaluate((e) => getComputedStyle(e, "::before").backgroundImage);

test("a task with two subtasks, a tag, an Unsplash cover and a picture: ⌘D puts the copy next to it and says so; after a reload the copy, its subtasks and the same picture are there", async ({ browser }) => {
  const { page, workspaceId } = await signedInPage(browser, { newContext: (c) => newContext(browser, c) });
  const routes = await routeUnsplashImages(page.context(), { only: true });
  const listId = await inboxListId(page);

  // The original, seeded through the server: a covered parent with two subtasks and a tag.
  const tag = createTag({ name: "work", color: HUES[0]!, sortKey: keyBetween(null, null) });
  tag.clientMutId = uuidv7();
  const parent = createTask({ listId, title: "Pack", sortKey: keyBetween(null, null), cover: seededCover(1) });
  const subs = ["Boots", "Tent"].map((title, i) => createTask({ listId, title, parentTaskId: parent.id, sortKey: keyBetween(i === 0 ? null : "a", null) }));
  const link = addTag(parent.id, tag.id);
  const mutations = [tag, parent, ...subs, link];
  for (const m of mutations) m.clientMutId = uuidv7();
  await pushMutations(page, workspaceId, mutations);
  await expect(packs(page)).toHaveCount(1);

  // The picture, pasted into its description like a user's.
  let editor = await openEditor(page, "Pack", "full");
  await description(editor).click();
  await sendFiles(description(editor), "paste", [{ name: "map.png", type: "image/png", png: [320, 200] }]);
  await expect(images(editor)).toHaveAttribute("data-state", "ready", { timeout: 20_000 });
  const [file] = await storedIds(workspaceId);
  await page.keyboard.press("Escape"); // writes the description, closes the editor
  await expect(fullEditor(page)).toHaveCount(0);
  const [original] = await rowIds(page, packs(page));
  expect(await coverOf(packs(page))).toContain("fixture-");

  // ⌘D on the selected row: the copy right next to it, the notice, the cover painted at once.
  await selectRow(page, packs(page));
  await page.keyboard.press(`${await modKey(page)}+d`);
  await expect(page.getByText("Task duplicated", { exact: true })).toBeVisible();
  await expect(packs(page)).toHaveCount(2);
  const [first, second] = await rowIds(page, packs(page));
  expect(first).toBe(original);
  expect(second).not.toBe(original);
  const both = ["• Pack ▾", "  • Boots", "  • Tent", "• Pack ▾", "  • Boots", "  • Tent"]; // the copy right after the original's subtree, with its own
  await expect.poll(() => taskTree(page)).toEqual(both);
  expect(await coverOf(packs(page).nth(1))).toBe(await coverOf(packs(page).nth(0)));

  // A reload bootstraps from the server: the copy, its subtasks, its tag and its picture came through.
  await page.reload();
  await expect(sidebar(page).getByRole("status")).toHaveCount(0);
  await expect(packs(page)).toHaveCount(2);
  expect(await rowIds(page, packs(page))).toEqual([original, second]);
  await expect.poll(() => taskTree(page)).toEqual(both);
  await expect.poll(async () => (await coverOf(packs(page).nth(1))).includes("fixture-")).toBe(true);
  await packs(page).nth(1).getByRole("button", { name: /^Pack/ }).first().dblclick();
  editor = fullEditor(page);
  await expect(editor.getByRole("textbox", { name: "Task title" })).toHaveValue("Pack");
  await expect(editor.getByRole("button", { name: "Remove tag work" })).toBeVisible();
  const picture = images(editor);
  await expect(picture).toHaveCount(1);
  await expect(picture).toHaveAttribute("data-state", "ready", { timeout: 20_000 });
  await expect.poll(() => picture.locator("img").evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(320);
  expect(await storedIds(workspaceId)).toEqual([file]); // the same file: nothing was uploaded or copied
  await expect(editor.getByText("Boots")).toBeVisible();
  await expect(editor.getByText("Tent")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(fullEditor(page)).toHaveCount(0);

  expect(routes.served.length, "the covers came from the fixture host").toBeGreaterThan(0);
  await page.context().close();
});

test("⌘D then ⌘Z on a task with subtasks and a tag: the copy, its subtree and its tag link are all gone, before and after a reload", async ({ browser }) => {
  const { page, workspaceId } = await signedInPage(browser);
  const listId = await inboxListId(page);
  const tag = createTag({ name: "work", color: HUES[0]!, sortKey: keyBetween(null, null) });
  const solo = createTask({ listId, title: "Solo", sortKey: keyBetween(null, null) });
  const subs = ["Boots", "Tent"].map((title, i) => createTask({ listId, title, parentTaskId: solo.id, sortKey: keyBetween(i === 0 ? null : "a", null) }));
  const mutations = [tag, solo, ...subs, addTag(solo.id, tag.id)];
  for (const m of mutations) m.clientMutId = uuidv7();
  await pushMutations(page, workspaceId, mutations);
  const one = ["• Solo ▾", "  • Boots", "  • Tent"];
  await expect.poll(() => taskTree(page)).toEqual(one);

  await selectRow(page, taskRow(page, "Solo"));
  await page.keyboard.press(`${await modKey(page)}+d`);
  await expect.poll(() => taskTree(page)).toEqual([...one, ...one]);

  await undo(page);
  await expect.poll(() => taskTree(page)).toEqual(one);

  // The server holds no copy either (the undo of a create deletes it with its subtree and its link): a bootstrap shows the original alone,
  // and the tag group lists the one task, still tagged.
  await page.reload();
  await expect(sidebar(page).getByRole("status")).toHaveCount(0);
  await expect.poll(() => taskTree(page)).toEqual(one);
  await groupBy(page, "Tag");
  await expect.poll(async () => (await outline(page)).filter((l) => l.startsWith("•") || l.startsWith("work"))).toEqual(["work 1", "• Solo"]);
  await page.context().close();
});

/** The cards titled `title` on `date`. */
const cardAt = (page: Page, date: string, title: string) => dayColumn(page, date).locator(".card").filter({ hasText: title });

test("⌘D on a calendar card: two cards at that time, in a cascade", async ({ browser }) => {
  const { page, workspaceId } = await signedInPage(browser);
  const left = (await leftDate(page))!;
  const date = addDays(left, 1);
  await createTimedTasks(page, workspaceId, [{ date, minute: 600, dur: 60 }], "Call");
  const title = `Call ${date} #1`;
  await expect(card(page, title)).toHaveCount(1, { timeout: 10_000 });

  await focusCard(page, title); // selects it
  await page.keyboard.press(`${await modKey(page)}+d`);
  const c = cardAt(page, date, title);
  await expect(c).toHaveCount(2, { timeout: 10_000 });
  const [a, b] = [await box(c.nth(0)), await box(c.nth(1))];
  expect(await c.nth(0).evaluate((el) => (el as HTMLElement).style.getPropertyValue("--start-min"))).toBe("600");
  expect(await c.nth(1).evaluate((el) => (el as HTMLElement).style.getPropertyValue("--start-min"))).toBe("600");
  // A cascade (UX polish 2026-11-19): the first column runs to the day's right edge, the second starts at its
  // middle and lies on it; both at the same time, ending at the same right edge.
  const [lo, hi] = a.x < b.x ? [a, b] : [b, a];
  expect(hi.x).toBeGreaterThan(lo.x + lo.width / 3);
  expect(Math.abs(lo.x + lo.width - (hi.x + hi.width))).toBeLessThanOrEqual(1);
  expect(Math.abs(lo.y - hi.y)).toBeLessThan(2);

  await undo(page);
  await expect(c).toHaveCount(1, { timeout: 10_000 });
  await page.context().close();
});

test("⌥-drag of a card to the next day: the original stays, the copy is there; ⌘Z removes it", async ({ browser }) => {
  const { page, workspaceId } = await signedInPage(browser);
  const left = (await leftDate(page))!;
  const day = addDays(left, 1);
  const next = addDays(left, 2);
  await createTimedTasks(page, workspaceId, [{ date: day, minute: 600, dur: 60 }], "Call");
  const title = `Call ${day} #1`;
  await ribbon(page).evaluate((el) => (el.scrollTop = 480));
  await frame(page);
  await expect(card(page, title)).toHaveCount(1, { timeout: 10_000 });

  const from = await box(card(page, title));
  const col = await box(dayColumn(page, next));
  await withAlt(page, async () => {
    await page.mouse.move(from.x + from.width / 2, from.y + 20);
    await page.mouse.down();
    await page.mouse.move(from.x + from.width / 2 + 8, from.y + 20, { steps: 2 });
    await page.mouse.move(col.x + col.width / 2, from.y + 20, { steps: 10 });
    await frame(page);
    await expect(calendar(page).locator(".ghost [data-ghost-count]")).toHaveText("+"); // a copy, as the drop will be
    await page.mouse.up();
  });
  const copy = cardAt(page, next, title);
  await expect(copy).toHaveCount(1, { timeout: 10_000 });
  expect(await copy.evaluate((el) => (el as HTMLElement).style.getPropertyValue("--start-min"))).toBe("600");
  await expect(dayColumn(page, day).locator(".card").filter({ hasText: title })).toHaveCount(1); // the original stays

  await undo(page);
  await expect(copy).toHaveCount(0, { timeout: 10_000 });
  await expect(dayColumn(page, day).locator(".card").filter({ hasText: title })).toHaveCount(1);
  await page.context().close();
});

test("⌘-click two rows, ⌥-drag one into another list: both copied there in order, originals in place; one ⌘Z removes both", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createList(page, "Work");
  await createTasksIn(page, "Inbox", ["A", "B", "C"]);
  await expect.poll(() => outline(page)).toEqual(["Inbox", "• A", "• B", "• C", "Work", "New list"]);

  await modClick(page, titleButton(page, "A"));
  await modClick(page, titleButton(page, "B"));
  await expect.poll(() => selectedCount(page)).toBe(2);

  await altDrag(page, taskRow(page, "B"), listRow(page, "Work"), 0.5, async () => {
    await expect(page.locator("[data-drag-ghost] [data-drag-count]")).toContainText("+"); // a copy of two
    await expect(taskRow(page, "A")).not.toHaveClass(/\bdragged\b/); // the originals are not dimmed
  });
  await expect.poll(() => outline(page)).toEqual(["Inbox", "• A", "• B", "• C", "Work", "• A", "• B", "New list"]);

  await undo(page); // one step for both copies
  await expect.poll(() => outline(page)).toEqual(["Inbox", "• A", "• B", "• C", "Work", "New list"]);
  await page.context().close();
});

test("a handled ⌘D opens no bookmark dialog; with nothing to duplicate it is left to the browser", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Solo"]);
  // After the app's own window listener (registered first), so it sees the final `defaultPrevented`.
  await page.evaluate(() => {
    const seen: boolean[] = [];
    (window as unknown as { __prevented: boolean[] }).__prevented = seen;
    window.addEventListener("keydown", (e) => {
      if ((e.key === "d" || e.key === "D") && (e.metaKey || e.ctrlKey)) seen.push(e.defaultPrevented);
    });
  });
  const prevented = () => page.evaluate(() => (window as unknown as { __prevented: boolean[] }).__prevented);
  const mod = await modKey(page);

  await blur(page);
  await page.keyboard.press(`${mod}+d`); // no subject: not handled, the browser keeps its own
  await expect.poll(prevented).toEqual([false]);
  await expect(taskRow(page, "Solo")).toHaveCount(1);

  await selectRow(page, taskRow(page, "Solo"));
  await page.keyboard.press(`${mod}+d`);
  await expect(taskRow(page, "Solo")).toHaveCount(2);
  expect(await prevented()).toEqual([false, true]);
  await page.context().close();
});

test("⌘D with a title being typed copies the typed title", async ({ browser }) => {
  const { page } = await signedInPage(browser);
  await createTasksIn(page, "Inbox", ["Draft"]);
  const editor = await openEditor(page, "Draft");
  const field = editor.getByRole("textbox", { name: "Task title" });
  await field.click();
  await page.keyboard.press("End");
  await page.keyboard.type(" plan"); // not committed: the field still has the focus
  await page.keyboard.press(`${await modKey(page)}+d`);

  await expect.poll(() => outline(page)).toEqual(["Inbox", "• Draft plan", "• Draft plan", "New list"]);
  await expect(taskRow(page, "Draft")).toHaveCount(0); // the original saved the typed title too
  await page.context().close();
});
