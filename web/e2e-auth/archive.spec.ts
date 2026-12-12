import { fromBinary } from "@bufbuild/protobuf";
import { expect, test, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { TaskStatus } from "../src/lib/core/pb/todopia/sync/v1/entities_pb";
import { SnapshotSchema } from "../src/lib/core/pb/todopia/sync/v1/sync_pb";
import { SYNC_HEADERS, ageDone, blur, createTasksIn, modKey, openEditor, sidebar, signedInPage, taskRow } from "./session";

// The device archive end to end (spec M4b §5, §11.1, ADR 0014): old completed tasks are not in the
// bootstrap, reach a fresh device through the background pull, are found by the sidebar search and
// by `⌘K`, open with their tag and subtask, and reopen through the checkbox; an old task reopened on
// a second device arrives on the first with its tag link and its subtask, live and after a reload
// (ADR 0007's limit). One account; its tasks are completed on device A, aged 200 days on the server
// (`worker dev-age-done`: the completions move into the past without a change row), and then read
// by devices that bootstrap afterwards (fresh browser contexts: an aged task keeps showing as it
// was on a device that already had it).

test.describe.configure({ mode: "serial" });

const ACCOUNT_TITLES = ["Ledger tagged", "Ledger parent", "Ledger described", "Ledger family"] as const;
/** The four tasks above and their two subtasks. */
const DONE_TASKS = 6;
const DAYS = 200;

const field = (page: Page) => sidebar(page).getByRole("searchbox", { name: "Search tasks" });
const results = (page: Page) => sidebar(page).getByRole("list", { name: "Search results" });
const resultTask = (page: Page, title: string) =>
  results(page)
    .locator("[data-task-id]")
    .filter({ has: page.getByRole("button", { name: title, exact: true }) });
const completedToggle = (page: Page) => sidebar(page).getByRole("button", { name: /^Completed \(/ });
const stillLoading = (page: Page) => sidebar(page).getByText("Older tasks are still loading");
const palette = (page: Page) => page.locator('[data-overlay="palette"]');

let device: BrowserContext;
let workspaceId: string;
const contexts: BrowserContext[] = [];

/** The workspace's done tasks as the server has them now (the bootstrap, before any aging). */
async function serverDone(page: Page): Promise<{ done: number; tagLinks: number; described: boolean }> {
  const res = await page.request.get(`/sync/bootstrap?ws=${workspaceId}`, { headers: SYNC_HEADERS });
  expect(res.status()).toBe(200);
  const snapshot = fromBinary(SnapshotSchema, new Uint8Array(await res.body()));
  const done = snapshot.tasks.filter((t) => t.status === TaskStatus.DONE);
  return {
    done: done.length,
    tagLinks: snapshot.taskTags.length,
    described: done.some((t) => t.title === "Ledger described" && t.descriptionMd.includes("zebra")),
  };
}

/** A new device of the same user: a fresh browser context (empty IndexedDB) signed in with the account's session. */
async function freshDevice(): Promise<Page> {
  const context = await device.browser()!.newContext({ baseURL: device.pages()[0]!.url() });
  contexts.push(context);
  await context.addCookies(await device.cookies());
  const page = await context.newPage();
  await page.goto("/app/");
  await expect(page.locator("[data-testid=shell]")).toBeVisible();
  await expect(sidebar(page).getByRole("status")).toHaveCount(0);
  return page;
}

/** Waits until the device's archive pull is complete (the results' "still loading" note is gone), through a query nothing matches. */
async function archiveLoaded(page: Page): Promise<void> {
  await field(page).fill("zzzqqq");
  await expect(sidebar(page).getByRole("status").filter({ hasText: "No tasks match" })).toBeVisible();
  await expect(stillLoading(page)).toHaveCount(0, { timeout: 30_000 });
  await field(page).fill("");
  await expect(results(page)).toHaveCount(0);
}

async function addTag(page: Page, editor: Locator, name: string): Promise<void> {
  await editor.getByRole("button", { name: "Add tag" }).click();
  await editor.getByRole("combobox", { name: "Add tag" }).fill(name);
  await page.keyboard.press("Enter");
  await expect(editor.getByRole("button", { name: `Remove tag ${name}` })).toBeVisible();
}

async function addSubtask(page: Page, editor: Locator, title: string): Promise<void> {
  const subtasks = editor.getByRole("region", { name: /^Subtasks/ });
  await subtasks.getByRole("textbox", { name: "Add subtask" }).click();
  await page.keyboard.type(title);
  await page.keyboard.press("Enter");
  await expect(subtasks.getByRole("button", { name: title, exact: true })).toBeVisible();
}

async function closeEditor(page: Page, editor: Locator): Promise<void> {
  await page.keyboard.press("Escape");
  if (await editor.isVisible()) await page.keyboard.press("Escape");
  await expect(editor).toHaveCount(0);
}

test.beforeAll(async ({ browser }) => {
  test.setTimeout(120_000);
  const signed = await signedInPage(browser);
  device = signed.page.context();
  workspaceId = signed.workspaceId;
  const page = signed.page;

  await createTasksIn(page, "Inbox", [...ACCOUNT_TITLES, "Fresh open"]);

  let editor = await openEditor(page, "Ledger tagged");
  await addTag(page, editor, "archtag");
  await closeEditor(page, editor);

  editor = await openEditor(page, "Ledger parent");
  await addSubtask(page, editor, "Ledger child");
  await closeEditor(page, editor);

  editor = await openEditor(page, "Ledger described");
  const description = editor.getByRole("textbox", { name: "Description" });
  await description.click();
  await page.keyboard.type("Receipts for the zebra audit");
  await closeEditor(page, editor); // Esc flushes the description

  editor = await openEditor(page, "Ledger family");
  await addTag(page, editor, "family");
  await addSubtask(page, editor, "Ledger family child");
  await closeEditor(page, editor);

  // Complete the four (a parent takes its open subtasks with it).
  for (const title of ACCOUNT_TITLES) {
    await taskRow(page, title).getByRole("checkbox", { name: `Complete ${title}` }).click();
    await expect(taskRow(page, title)).toHaveCount(0);
  }
  await blur(page);

  // The server has all of it, then the completions move 200 days into the past.
  await expect.poll(() => serverDone(page), { timeout: 20_000 }).toEqual({ done: DONE_TASKS, tagLinks: 2, described: true });
  expect(ageDone(workspaceId, DAYS)).toBe(DONE_TASKS);
});

test.afterAll(async () => {
  for (const context of contexts) await context.close();
  await device.close();
});

test("a fresh device has none of them in a list; search finds each in Completed with its date; ⌘K finds one", async () => {
  const page = await freshDevice();
  await expect(taskRow(page, "Fresh open")).toBeVisible();
  // Not in the bootstrap, so not in the Inbox's "Completed" (and it has no toggle at all).
  await expect(completedToggle(page)).toHaveCount(0);
  for (const title of ACCOUNT_TITLES) await expect(taskRow(page, title)).toHaveCount(0);

  await archiveLoaded(page);

  // Nothing open matches "ledger": "Completed" opens by itself, with all six old tasks.
  await field(page).fill("ledger");
  await expect(completedToggle(page)).toHaveText(new RegExp(`Completed \\(${DONE_TASKS}\\)`));
  await expect(completedToggle(page)).toHaveAttribute("aria-expanded", "true");
  for (const title of [...ACCOUNT_TITLES, "Ledger child", "Ledger family child"]) {
    const row = resultTask(page, title);
    await expect(row).toHaveCount(1);
    await expect(row).toContainText("Inbox");
    await expect(row).toContainText(/Done \d{1,2} \w{3} 20\d\d/); // its completion date: 200 days back
  }

  // A description-only match is found too, with its snippet.
  await field(page).fill("zebra");
  await expect(resultTask(page, "Ledger described")).toContainText("Receipts for the zebra audit");

  // Leaving the search: the 90-day window keeps them out of the list, though they are in the store now.
  await field(page).fill("");
  await expect(results(page)).toHaveCount(0);
  await expect(completedToggle(page)).toHaveCount(0);
  for (const title of ACCOUNT_TITLES) await expect(taskRow(page, title)).toHaveCount(0);

  // ⌘K.
  await blur(page);
  await page.keyboard.press(`${await modKey(page)}+k`);
  await expect(palette(page)).toBeVisible();
  await page.getByRole("combobox", { name: "Search or run a command" }).fill("ledger tagged");
  const option = palette(page).getByRole("group", { name: "Tasks" }).getByRole("option", { name: /^Ledger tagged/ });
  await expect(option).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(palette(page)).toHaveCount(0);
});

test("an old task opens with its tag and its subtask; its checkbox reopens it, into the list after a reload", async () => {
  const page = await freshDevice();
  await archiveLoaded(page);

  await field(page).fill("tagged");
  await resultTask(page, "Ledger tagged").getByRole("button", { name: "Ledger tagged", exact: true }).click();
  let editor = page.locator("[role=dialog]:not([aria-modal=true])").filter({ has: page.getByRole("textbox", { name: "Task title" }) });
  await expect(editor.getByRole("textbox", { name: "Task title" })).toHaveValue("Ledger tagged");
  await expect(editor.getByRole("button", { name: "Remove tag archtag" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(editor).toHaveCount(0);

  await field(page).fill("parent");
  await resultTask(page, "Ledger parent").getByRole("button", { name: "Ledger parent", exact: true }).click();
  editor = page.locator("[role=dialog]:not([aria-modal=true])").filter({ has: page.getByRole("textbox", { name: "Task title" }) });
  await expect(editor.getByRole("textbox", { name: "Task title" })).toHaveValue("Ledger parent");
  await expect(editor.getByRole("region", { name: /^Subtasks/ }).getByRole("button", { name: "Ledger child", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(editor).toHaveCount(0);

  // Reopen "Ledger tagged" with its checkbox: it joins the open results.
  await field(page).fill("tagged");
  await resultTask(page, "Ledger tagged").getByRole("checkbox", { name: "Mark Ledger tagged as not done" }).click();
  await expect(resultTask(page, "Ledger tagged").getByRole("checkbox", { name: "Complete Ledger tagged" })).toBeVisible();
  await field(page).fill("");
  await expect(taskRow(page, "Ledger tagged")).toBeVisible(); // open again, in its list

  // The reopen is on the server before the reload (as the other reload specs wait). The reload can still land between
  // the reopen's write and its promotion's (the tag link, from the device archive): the next start resumes the
  // promotion (ADR 0014 amendment; a loaded CI runner hit that gap, 2026-12-11).
  await expect(page.locator('[data-sync="synced"]')).toBeAttached();
  await expect(page.locator("[data-sync]")).toHaveAttribute("data-pending", "0");
  await page.reload();
  await expect(page.locator("[data-testid=shell]")).toBeVisible();
  await expect(taskRow(page, "Ledger tagged")).toBeVisible();
  await expect(taskRow(page, "Ledger tagged").getByRole("checkbox", { name: "Complete Ledger tagged" })).toBeVisible();
  const reopened = await openEditor(page, "Ledger tagged");
  await expect(reopened.getByRole("button", { name: "Remove tag archtag" })).toBeVisible();
});

test("an old task reopened on a second device arrives on the first with its tag and its subtask, live and after a reload", async () => {
  const first = await freshDevice();
  await archiveLoaded(first);
  await expect(taskRow(first, "Ledger family")).toHaveCount(0);

  const second = await freshDevice();
  await archiveLoaded(second);
  await field(second).fill("family");
  await resultTask(second, "Ledger family").getByRole("checkbox", { name: "Mark Ledger family as not done" }).click();
  await expect(resultTask(second, "Ledger family").getByRole("checkbox", { name: "Complete Ledger family" })).toBeVisible();

  // The first device: the task is in its list, with the tag and the (done) subtask.
  await expect(taskRow(first, "Ledger family")).toBeVisible({ timeout: 15_000 });
  const check = async (page: Page) => {
    const editor = await openEditor(page, "Ledger family");
    await expect(editor.getByRole("button", { name: "Remove tag family" })).toBeVisible();
    await expect(editor.getByRole("region", { name: /^Subtasks/ }).getByRole("button", { name: "Ledger family child", exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(editor).toHaveCount(0);
  };
  await check(first);

  await first.reload();
  await expect(first.locator("[data-testid=shell]")).toBeVisible();
  await expect(taskRow(first, "Ledger family")).toBeVisible();
  await check(first);
});
