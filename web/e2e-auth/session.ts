import { execFileSync, spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { readFileSync } from "node:fs";
import { create, fromBinary, toBinary } from "@bufbuild/protobuf";
import { timestampFromMs } from "@bufbuild/protobuf/wkt";
import { expect, type Browser, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { uuidv7 } from "../src/lib/core/id";
import { keyBetween } from "../src/lib/core/order";
import { CoverSource, DayReminderSchema, EntityKind, Op, ReminderSchema, RepeatMode, ScheduleKind, TaskCoverSchema, TaskSchema, TaskStatus, type TaskCover } from "../src/lib/core/pb/todopia/sync/v1/entities_pb";
import { HUES, createList as createListMutation } from "../src/lib/model/list";
import { createTag } from "../src/lib/model/tag";
import { createTask as createTaskMutation } from "../src/lib/model/task";
import { loadUuid5 } from "../src/lib/core/uuid5-chunk";
import { addTag } from "../src/lib/model/task-tag";
import { MutationSchema, PushResultSchema, PushSchema, type Mutation } from "../src/lib/core/pb/todopia/sync/v1/sync_pb";
import { PROTOCOL_VERSION } from "../src/lib/sync/transport";
import { execWithPayload } from "../test/exec-with-payload";
import { fixturePhotos, fixtureRaw } from "./fake-unsplash";
import { AUTH_ORIGIN, DATABASE_URL_ENV, MAIL_FILE_ENV, PUSH_FILE_ENV, WORKER_BIN_ENV } from "./stack";

// Shared helpers of the `auth` project. The server's per-IP auth limits (sign-in 10/min; sign-up,
// reset and delete requests ONE bucket of 5/min; code verification 20/min) see every spec as
// 127.0.0.1, so a test that does not test sign-up itself starts from `signedInPage`, which costs
// none of them.

/**
 * Whether CDP's `Input.synthesizeScrollGesture` with a touch source scrolls here. In headless Chromium on Linux (a hosted
 * CI runner) it scrolls nothing (Chromium's own synthetic-gesture tests are off on Linux), so the Chromium specs that
 * swipe with it skip there and run on the maintainer's Mac (ADR 0066).
 */
export const SYNTHETIC_TOUCH_SCROLL = process.platform !== "linux";
export const NO_SYNTHETIC_TOUCH_SCROLL = "headless Chromium on Linux scrolls nothing on a synthetic touch swipe (ADR 0066)";

export const uniqueEmail = (tag: string) =>
  `${tag}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}@example.com`;

/**
 * How a test user's lists show completed tasks: `"shown"` (the suites' baseline: every list has its
 * "Completed (N)" block) or `"default"` (a real new user's settings: completed tasks hidden).
 */
export type CompletedTasks = "shown" | "default";

export interface DevAccount {
  email: string;
  userId: string;
  workspaceId: string;
  inboxId: string;
  session: string;
}

/**
 * `worker dev-session` (never in prod): a password-less user with a workspace and a session token.
 * A new user starts with completed tasks hidden; `"shown"` (the default here) passes the worker's
 * `--show-completed`, which turns that off in the settings row before any client bootstraps.
 */
function devSessionSync(email: string, completed: CompletedTasks = "shown"): { session: string; workspace_id: string; inbox_id?: string; user_id?: string } {
  const bin = process.env[WORKER_BIN_ENV];
  const databaseUrl = process.env[DATABASE_URL_ENV];
  if (!bin || !databaseUrl) throw new Error("global-setup did not run");
  const args = ["dev-session", "--email", email, ...(completed === "shown" ? ["--show-completed"] : [])];
  const out = execFileSync(bin, args, {
    env: { PATH: process.env.PATH ?? "", TP_ENV: "dev", DATABASE_URL: databaseUrl },
    stdio: "pipe",
    encoding: "utf8",
  });
  return JSON.parse(out.trim().split("\n").at(-1)!) as { session: string; workspace_id: string; inbox_id?: string; user_id?: string };
}

/** One persistent `worker dev-session --stdio` process per Playwright worker (reuses one pgxpool). */
let sessionProc: ChildProcessWithoutNullStreams | null = null;
let sessionKey = "";
let sessionBuf = "";
let sessionQueue: Promise<unknown> = Promise.resolve();
let pendingLine: { resolve: (line: string) => void; reject: (err: Error) => void } | null = null;

function drainSessionLine(): string | null {
  const nl = sessionBuf.indexOf("\n");
  if (nl === -1) return null;
  const line = sessionBuf.slice(0, nl);
  sessionBuf = sessionBuf.slice(nl + 1);
  return line;
}

function ensureSessionProc(): ChildProcessWithoutNullStreams {
  const bin = process.env[WORKER_BIN_ENV];
  const databaseUrl = process.env[DATABASE_URL_ENV];
  if (!bin || !databaseUrl) throw new Error("global-setup did not run");
  const key = `${bin}\0${databaseUrl}`;
  if (sessionProc && sessionProc.exitCode === null && !sessionProc.killed && sessionKey === key) return sessionProc;
  if (sessionProc && sessionProc.exitCode === null && !sessionProc.killed) {
    try {
      sessionProc.kill();
    } catch {
      // already exited
    }
  }
  const child = spawn(bin, ["dev-session", "--stdio"], {
    env: { PATH: process.env.PATH ?? "", TP_ENV: "dev", DATABASE_URL: databaseUrl },
    stdio: ["pipe", "pipe", "pipe"],
  });
  sessionProc = child;
  sessionKey = key;
  sessionBuf = "";
  let stderr = "";
  const onProcessExit = () => {
    try {
      child.kill();
    } catch {
      // already exited
    }
  };
  process.once("exit", onProcessExit);
  const fail = (err: Error) => {
    process.off("exit", onProcessExit);
    if (sessionProc !== child) return;
    sessionProc = null;
    sessionKey = "";
    sessionBuf = "";
    if (pendingLine) {
      const p = pendingLine;
      pendingLine = null;
      p.reject(err);
    }
  };
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk: string) => {
    stderr += chunk;
  });
  child.stdin.on("error", fail);
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => {
    if (sessionProc !== child) return;
    sessionBuf += chunk;
    if (pendingLine) {
      const line = drainSessionLine();
      if (line !== null) {
        const p = pendingLine;
        pendingLine = null;
        p.resolve(line);
      }
    }
  });
  child.once("error", fail);
  child.once("exit", (code, sig) => fail(new Error(`worker dev-session --stdio exited (${code ?? sig}): ${stderr.trim()}`)));
  return child;
}

function devSessionAsync(email: string, completed: CompletedTasks = "shown", onboarding = false): Promise<{ user_id: string; workspace_id: string; inbox_id: string; session: string }> {
  const run = async () => {
    if (sessionBuf.length > 0 && sessionProc) {
      // Protocol desync: discard the stale child so we never return another request's session.
      const stale = sessionProc;
      sessionProc = null;
      sessionKey = "";
      sessionBuf = "";
      try {
        stale.kill();
      } catch {
        // already exited
      }
    }
    const child = ensureSessionProc();
    const line = await new Promise<string>((resolve, reject) => {
      pendingLine = { resolve, reject };
      child.stdin.write(`${JSON.stringify({ email, show_completed: completed === "shown", onboarding })}\n`, (err) => {
        if (err && pendingLine) {
          const p = pendingLine;
          pendingLine = null;
          p.reject(err);
        }
      });
    });
    const parsed = JSON.parse(line) as { user_id?: string; workspace_id?: string; inbox_id?: string; session?: string; error?: string };
    if (parsed.error) throw new Error(`dev-session: ${parsed.error}`);
    return parsed as { user_id: string; workspace_id: string; inbox_id: string; session: string };
  };
  const next = sessionQueue.then(run, run);
  sessionQueue = next.catch(() => {});
  return next;
}

/**
 * Creates a password-less dev account + workspace + Inbox + session cookie over the persistent worker pool. The account
 * has seen the welcome tour unless `o.onboarding` (onboarding spec: the tour would cover every spec's planner); `o.email`
 * reuses an account (a fresh session for it).
 */
export async function createAccount(completed: CompletedTasks = "shown", o: { onboarding?: boolean; email?: string } = {}): Promise<DevAccount> {
  const email = o.email ?? uniqueEmail("planner");
  const r = await devSessionAsync(email, completed, o.onboarding ?? false);
  return { email, userId: r.user_id, workspaceId: r.workspace_id, inboxId: r.inbox_id, session: r.session };
}

/** A user without a password or a browser session. */
export function createPasswordlessUser(email: string): void {
  devSessionSync(email);
}

/**
 * Bulk-loads `OP_CREATE` mutations (tags, tasks, task_tags) straight into Postgres via `worker dev-seed`
 * (`COPY` in one transaction, no change rows, bumps `workspace.last_sync_id`). Use before a client
 * bootstraps so large fixtures load in ~50 ms instead of hundreds of HTTP pushes.
 */
export function devSeed(workspaceId: string, mutations: Mutation[]): void {
  if (mutations.length === 0) return;
  const bin = process.env[WORKER_BIN_ENV];
  const databaseUrl = process.env[DATABASE_URL_ENV];
  if (!bin || !databaseUrl) throw new Error("global-setup did not run");
  const push = create(PushSchema, { workspaceId, mutations });
  // From a file, never `input`: see `execWithPayload` (a lost wake-up froze a run for 97 minutes).
  execWithPayload(bin, ["dev-seed"], toBinary(PushSchema, push), {
    env: { PATH: process.env.PATH ?? "", TP_ENV: "dev", DATABASE_URL: databaseUrl },
  });
}

/**
 * Opens `/app/` in a new browser context authenticated as `account`, waiting for the shell and Inbox.
 * `beforeGoto` runs after cookies/push stubs are attached and before `page.goto("/app/")` (e.g. to
 * install probes, route fixture images, or seed Postgres with `browserWeekStart(page)`).
 */
export async function openAccountPage(
  browser: Browser,
  account: DevAccount,
  o: {
    context?: Parameters<Browser["newContext"]>[0];
    push?: { permission?: "granted" | "denied" };
    newContext?: (options: Parameters<Browser["newContext"]>[0]) => Promise<BrowserContext>;
    beforeGoto?: (context: BrowserContext, page: Page) => Promise<void>;
  } = {},
): Promise<Page> {
  const context = await (o.newContext ?? ((c) => browser.newContext(c)))({ baseURL: AUTH_ORIGIN, ...o.context });
  try {
    await context.addCookies([{ name: "tp_session", value: account.session, url: AUTH_ORIGIN, httpOnly: true, sameSite: "Lax" }]);
    if (o.push) await stubPush(context, o.push);
    const page = await context.newPage();
    if (o.beforeGoto) await o.beforeGoto(context, page);
    await page.goto("/app/");
    await expect(page.locator("[data-testid=shell]")).toBeVisible();
    await expect(sidebar(page).getByRole("status")).toHaveCount(0, { timeout: 30_000 }); // "Syncing…" until the Inbox arrives; 10 000 tasks take their time beside other tests
    return page;
  } catch (err) {
    await context.close().catch(() => {});
    throw err;
  }
}

/**
 * The calendar's current week start ISO date on `page`'s clock and locale (same rule as `core/time`
 * `localeWeekStart` + `model/ribbon` `weekStartDay`), readable on `about:blank` before `/app/` loads.
 */
export function browserWeekStart(page: Page): Promise<string> {
  return page.evaluate(() => {
    const d = new Date();
    const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const lang = new Intl.DateTimeFormat().resolvedOptions().locale;
    const loc = new Intl.Locale(lang) as Intl.Locale & { getWeekInfo?: () => { firstDay: number }; weekInfo?: { firstDay: number } };
    const fd = (loc.getWeekInfo?.() ?? loc.weekInfo)?.firstDay;
    const weekStart = fd !== undefined && fd >= 1 && fd <= 7 ? fd : 1;
    const utc = new Date(`${iso}T00:00:00Z`);
    const wd = ((utc.getUTCDay() + 6) % 7) + 1;
    utc.setUTCDate(utc.getUTCDate() - ((wd - weekStart + 7) % 7));
    return utc.toISOString().slice(0, 10);
  });
}

/**
 * A new browser context signed in as a new password-less user (the worker's `dev-session` plus its
 * session cookie), on `/app/` with the Inbox loaded, and the id of the user's workspace. No auth
 * endpoint is called, so it costs none of the per-IP budgets. The caller closes `page.context()`.
 * `o.context` adds browser context options (a zone, a viewport); `o.push` stubs push in the context
 * before the page exists (`stubPush`). `o.completed` (default `"shown"`) is how the lists show
 * completed tasks: the suites expect each list's "Completed (N)" block, so the user's "hide completed
 * tasks" starts off; `"default"` keeps a real new user's setting (hidden).
 */
export async function signedInPage(
  browser: Browser,
  o: {
    context?: Parameters<Browser["newContext"]>[0];
    push?: { permission?: "granted" | "denied" };
    /** Makes the context (default `browser.newContext`): the attachments specs need a persistent one in WebKit (`attachments-helpers.ts`). */
    newContext?: (options: Parameters<Browser["newContext"]>[0]) => Promise<BrowserContext>;
    completed?: CompletedTasks;
    /** The account has not seen the welcome tour yet (it opens on the planner). */
    onboarding?: boolean;
  } = {},
): Promise<{ page: Page; email: string; workspaceId: string }> {
  const account = await createAccount(o.completed, { onboarding: o.onboarding });
  const page = await openAccountPage(browser, account, o);
  return { page, email: account.email, workspaceId: account.workspaceId };
}

/**
 * Cuts this page off the sync server for every connection made from now on (reload the page to
 * apply it to the running engine): the WebSocket is accepted by Playwright and never forwarded, so
 * no HelloAck ever comes and nothing is pushed, and the HTTP bootstrap / fallback requests fail.
 * Other pages of the context are not affected.
 */
export async function holdSync(page: Page): Promise<void> {
  await page.routeWebSocket(/\/sync\/ws/, () => {});
  await page.route(/\/sync\//, (r) => r.abort("internetdisconnected"));
}

/** The list sidebar. */
export const sidebar = (page: Page) => page.getByRole("complementary", { name: "Lists" });

/** A press on a neutral spot of the sidebar: the header's own edge, beside its search field. */
export const pressBeside = (page: Page) => sidebar(page).locator(".head-box").click({ position: { x: 3, y: 3 } });

export type Grouping = "List" | "Priority" | "Tag";
const GROUPING_TITLE: Record<Grouping, string> = { List: "Lists", Priority: "Priority", Tag: "Tags" };

/**
 * Groups the right panel (the lists or the backlog) through its ⋯ "More" menu ("Group by list / priority /
 * tag"; UX polish 2026-11-19: the header's switch moved there).
 */
export async function groupBy(page: Page, by: Grouping): Promise<void> {
  await page.locator('aside[data-surface="sidebar"]').getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("menuitem", { name: `Group by ${by.toLowerCase()}` }).click();
  await expect(page.getByRole("menu")).toHaveCount(0);
}

/** The sidebar's heading names its grouping: "Lists", "Priority" or "Tags". */
export async function expectGrouping(page: Page, by: Grouping): Promise<void> {
  await expect(sidebar(page).getByRole("heading", { level: 2 })).toHaveText(GROUPING_TITLE[by]);
}

/**
 * The sidebar lists only the tasks without a schedule by default. This runs the filter command from
 * the ⋯ menu like a user: `show` lists the scheduled tasks too (the title says what the item does),
 * `false` hides them again. The choice is per device, so it survives a reload of the page.
 */
export async function showScheduledTasks(page: Page, show = true): Promise<void> {
  await sidebar(page).getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("menuitem", { name: show ? "Show scheduled tasks" : "Hide scheduled tasks", exact: true }).click();
}

/**
 * The synced "hide completed tasks" preference, from the ⋯ menu like a user: `show` false removes every
 * list's "Completed" block, true brings it back (the item's title says what it does).
 */
export async function toggleCompletedTasks(page: Page, show: boolean): Promise<void> {
  await sidebar(page).getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("menuitem", { name: show ? "Show completed tasks" : "Hide completed tasks", exact: true }).click();
}

/** The sidebar row of the list named `name` (its name button; the Inbox too). */
export const listRow = (page: Page, name: string) =>
  sidebar(page)
    .locator("[data-list-id]")
    .filter({ has: page.getByRole("button", { name, exact: true }) });

/**
 * The sidebar's open add-task draft (M4b): the input exists only while a draft is open ("+ Add task"
 * or `c`). The calendar's own draft input shares the label, hence the scope.
 */
export const newTaskField = (page: Page) => sidebar(page).getByRole("textbox", { name: "New task" });

/** Opens the add-task draft of the target group the way a user does: `c` (focus must not be in a text field). */
export async function openNewTask(page: Page): Promise<Locator> {
  await page.keyboard.press("c");
  const field = newTaskField(page);
  await expect(field).toBeFocused();
  return field;
}

/** The sidebar row of the task titled `title` (the slot holding its title button). */
export const taskRow = (page: Page, title: string) =>
  sidebar(page)
    .locator("[data-task-id]")
    .filter({ has: page.getByRole("button", { name: title, exact: true }) });

/** The compact task editor (a `Popover`, not modal; not the list picker or a menu). */
export const compactEditor = (page: Page) =>
  page.locator("[role=dialog]:not([aria-modal=true])").filter({ has: page.getByRole("textbox", { name: "Task title" }) });

/** The full task editor (a modal `Dialog`). */
export const fullEditor = (page: Page) => page.locator("[role=dialog][aria-modal=true]");

/** Opens the editor on `title` (its first row, in Tag grouping a task has one per tag): a click opens it compact, a double click full. */
export async function openEditor(page: Page, title: string, mode: "compact" | "full" = "compact"): Promise<Locator> {
  const button = taskRow(page, title).getByRole("button", { name: title, exact: true }).first();
  if (mode === "full") await button.dblclick();
  else await button.click();
  const editor = mode === "full" ? fullEditor(page) : compactEditor(page);
  await expect(editor.getByRole("textbox", { name: "Task title" })).toHaveValue(title);
  return editor;
}

/** The schedule chip of an open editor ("Schedule: No date", "Schedule: Mon 16 Nov · 10:00–11:00"). */
export const scheduleChip = (editor: Locator) => editor.getByRole("button", { name: /^Schedule: / });

/** The schedule panel (a popover over the editor). */
export const schedulePanel = (page: Page) => page.getByRole("dialog", { name: "Schedule" });

export interface ScheduleSteps {
  /** A quick button of the panel. */
  preset?: "Today" | "Tomorrow" | "Next week" | "Clear";
  /** An ISO day to pick (the grid pages to its month first), and the last day of a range from it (Shift-click). */
  day?: string;
  through?: string;
  /** The All day switch, set to this state. */
  allDay?: boolean;
  /** Typed into the time fields (Enter commits each). */
  start?: string;
  end?: string;
}

/**
 * Drives the editor's schedule panel like a user: opens it from the chip (when it is not open), applies
 * the steps in the order preset, day, range, All day, start, end, and closes it with `Esc`. One call is
 * one panel session (one undo step).
 */
export async function setSchedule(page: Page, editor: Locator, steps: ScheduleSteps): Promise<void> {
  const panel = schedulePanel(page);
  if (!(await panel.isVisible())) {
    await scheduleChip(editor).click();
    await expect(panel).toBeVisible();
  }
  if (steps.preset) await panel.getByRole("button", { name: steps.preset, exact: true }).click();
  if (steps.day) {
    await showMonthOf(panel, steps.day);
    await panel.locator(`[role=gridcell][data-date="${steps.day}"]`).click();
    if (steps.through) await panel.locator(`[role=gridcell][data-date="${steps.through}"]`).click({ modifiers: ["Shift"] });
  }
  if (steps.allDay !== undefined) {
    const toggle = panel.getByRole("switch", { name: "All day" });
    if ((await toggle.isChecked()) !== steps.allDay) await toggle.click();
    await expect(toggle).toBeChecked({ checked: steps.allDay });
  }
  for (const [name, text] of [["Starts", steps.start], ["Ends", steps.end]] as const) {
    if (text === undefined) continue;
    const field = panel.getByRole("combobox", { name });
    await field.fill(text);
    await field.press("Enter");
  }
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
}

/** Pages the panel's month grid to the month of the ISO `day`. */
async function showMonthOf(panel: Locator, day: string): Promise<void> {
  const [year, month] = day.split("-").map(Number) as [number, number];
  const shownDay = await panel.locator("[role=gridcell]:not([data-outside])").first().getAttribute("data-date");
  const [shownYear, shownMonth] = (shownDay ?? "").split("-").map(Number) as [number, number];
  const steps = (year - shownYear) * 12 + (month - shownMonth);
  for (let i = 0; i < Math.abs(steps); i++) {
    await panel.getByRole("button", { name: steps > 0 ? "Next month" : "Previous month" }).click();
  }
  await expect(panel.locator(`[role=gridcell][data-date="${day}"]`)).toBeVisible();
}

/** The row's context menu (right-click on its name). */
export async function openListMenu(page: Page, name: string): Promise<void> {
  await listRow(page, name).getByRole("button", { name, exact: true }).click({ button: "right" });
  await expect(page.getByRole("menu")).toBeVisible();
}

/** Creates a top-level list through the "New list" row and its inline input. */
export async function createList(page: Page, name: string): Promise<void> {
  await sidebar(page).getByRole("button", { name: "New list", exact: true }).click();
  await page.getByRole("textbox", { name: "New list name" }).fill(name);
  await page.keyboard.press("Enter");
  await expect(listRow(page, name)).toBeVisible();
}

/** Creates a sublist of `parent` through its row menu ("New sublist"). */
export async function createSublist(page: Page, parent: string, name: string): Promise<void> {
  await openListMenu(page, parent);
  await page.getByRole("menuitem", { name: "New sublist", exact: true }).click();
  await page.getByRole("textbox", { name: "New list name" }).fill(name);
  await page.keyboard.press("Enter");
  await expect(listRow(page, name)).toBeVisible();
}

/**
 * Makes `listName` the target (focus on its chevron: a `focusin` on the row; a click on the name
 * would collapse the list), opens that list's draft with `c` and types one task per title (`Enter` keeps
 * the draft open), then closes it with `Esc`.
 */
export async function createTasksIn(page: Page, listName: string, titles: string[]): Promise<void> {
  await listRow(page, listName)
    .getByRole("button", { name: /^(Collapse|Expand) / })
    .focus();
  const field = await openNewTask(page);
  await expect(field).toHaveAttribute("placeholder", `Add a task to ${listName}`);
  for (const title of titles) {
    await field.fill(title);
    await field.press("Enter");
    await expect(field).toHaveValue("");
  }
  await field.press("Escape");
  await expect(field).toHaveCount(0);
}

/**
 * The mounted rows of `panel` (the lists, or the backlog's `backlogPanel`), top to bottom, as text: a list is its name indented by two spaces per level
 * below the first (its slot's `data-depth`, the model's depth: never a pixel indent, which is design), a task is "• title", the toggles keep their text.
 * The "+ Add task" rows are left out; an open draft shows as an empty line.
 */
export function outline(page: Page, panel: Locator = sidebar(page)): Promise<string[]> {
  // One evaluation over the aside, which queries the slots itself: `locator.evaluateAll` fetches the
  // elements in one protocol step and runs the function in the next, and a re-render between the two
  // (the tree after a list's undo shows a collapsed frame) leaves detached slots, whose boxes read 0
  // (a negative indent, then `repeat(-n)` throws).
  return panel.evaluate((aside) => {
    const all = [...aside.querySelectorAll("[data-key]")];
    // The "+ Add task" rows (key `a:`) are chrome, not content: the outline keeps lists, tasks and toggles.
    const slots = all.filter((s) => !(s as HTMLElement).dataset.key?.startsWith("a:"));
    const depthOf = (el: Element) => Number((el as HTMLElement).dataset.depth ?? 0);
    const first = slots.find((s) => (s as HTMLElement).dataset.key?.startsWith("l:")) ?? slots[0];
    const base = first ? depthOf(first) : 0; // no rows mounted yet (a panel just shown): an empty outline, the poll retries
    return slots
      .map((s) => ({ s: s as HTMLElement, top: parseFloat((s as HTMLElement).style.top) }))
      .sort((a, b) => a.top - b.top)
      .map(({ s }) => {
        const key = s.dataset.key ?? "";
        if (key.startsWith("l:")) {
          const depth = Math.max(depthOf(s) - base, 0);
          return " ".repeat(depth * 2) + (s.querySelector("button[data-drag-handle]")?.textContent ?? "");
        }
        if (key.startsWith("t:")) return `• ${s.querySelector("button[data-drag-handle]")?.textContent ?? ""}`;
        const copy = s.cloneNode(true) as HTMLElement;
        copy.querySelectorAll(".sr-only").forEach((el) => el.remove());
        return (copy.textContent ?? "").replace(/\s+/g, " ").trim();
      });
  });
}

/**
 * The mounted task rows, top to bottom, as an outline of the task tree: two spaces per level of
 * nesting (the slots' `data-depth`, relative to the shallowest row: the model's depth, not the pixel indent,
 * so a new `TREE_STEP` breaks no spec), "• title", and " ▾" / " ▸" after a task with a chevron (expanded /
 * collapsed). Lists and toggles are left out.
 */
export function taskTree(page: Page, panel: Locator = sidebar(page)): Promise<string[]> {
  return panel.evaluate((aside) => {
    const slots = [...aside.querySelectorAll("[data-key^='t:']")]; // one evaluation: see `outline`
    const depthOf = (el: HTMLElement) => Number(el.dataset.depth ?? 0);
    const rows = slots
      .map((s) => ({ s: s as HTMLElement, top: parseFloat((s as HTMLElement).style.top) }))
      .sort((a, b) => a.top - b.top);
    const base = Math.min(...rows.map(({ s }) => depthOf(s)));
    return rows.map(({ s }) => {
      const chevron = s.querySelector("button[aria-expanded]");
      const mark = chevron ? (chevron.getAttribute("aria-expanded") === "true" ? " ▾" : " ▸") : "";
      const title = s.querySelector("button[data-drag-handle]")?.textContent ?? "";
      return `${"  ".repeat(depthOf(s) - base)}• ${title}${mark}`;
    });
  });
}

/**
 * The key that is `mod` for the app: the same rule as `isApplePlatform` (`lib/commands/keymap.ts`),
 * evaluated in the page, so the spec presses what the app listens to whatever the host is.
 */
export async function modKey(page: Page): Promise<"Meta" | "Control"> {
  const apple = await page.evaluate(() => {
    const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
    return /^(mac|iphone|ipad)/i.test(nav.userAgentData?.platform || nav.platform || "");
  });
  return apple ? "Meta" : "Control";
}

// Pointer drags in the sidebar (dnd.spec.ts, tags.spec.ts, subtasks.spec.ts).

// The sidebar's `aside` is named "Lists" or, in the backlog, "Backlog": `data-surface` finds either.
export const scroller = (page: Page) => page.locator("aside[data-surface=sidebar] .list");
export const indicator = (page: Page) => page.locator("aside[data-surface=sidebar]").locator(".line, .gap, .inside");
/** The sidebar's drag slides have settled (ADR 0021's make-room: rows glide by `translate` while a drag makes room). */
export const settled = (page: Page) =>
  page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running" || !(a as CSSTransition).transitionProperty));
export const blur = (page: Page) => page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
export const frame = (page: Page) => page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));

/** The point `frac` of the way down `slot`, `dx` px right of its left edge. */
export async function pointIn(slot: Locator, frac = 0.5, dx = 90) {
  const box = (await slot.boundingBox())!;
  return { x: box.x + dx, y: box.y + box.height * frac };
}

/** A mouse drag in steps: press, pass the 4 px threshold, `over` a row, then `drop()` or `esc()`. */
export async function startDrag(page: Page, source: Locator) {
  const from = await pointIn(source);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 3, from.y + 6, { steps: 2 });
  await expect(scroller(page)).toHaveAttribute("data-drop", /ok|none/);
  return {
    /** Over `frac` of `target`'s height, measured once the rows' slides have settled (a drag makes room by sliding them). */
    async over(target: Locator, frac = 0.5) {
      await settled(page);
      const to = await pointIn(target, frac);
      await page.mouse.move(to.x, to.y, { steps: 8 });
      await frame(page);
    },
    async at(x: number, y: number) {
      await page.mouse.move(x, y, { steps: 8 });
      await frame(page);
    },
    drop: () => page.mouse.up(),
  };
}

/** Runs `body` with ⌥ held (a copy, duplicate spec §6.1: the pointer events carry `altKey`); released after it, whatever happens. */
export async function withAlt<T>(page: Page, body: () => Promise<T>): Promise<T> {
  await page.keyboard.down("Alt");
  try {
    return await body();
  } finally {
    await page.keyboard.up("Alt");
  }
}

/**
 * A mouse drag of `source` over `target` with ⌥ held from before the press to after the release, in `startDrag`'s
 * steps; ends in the drop. `during` runs once the pointer is over `target` and before the release (assertions on the
 * ghost and the make-room). The calendar specs drag cards and bars themselves and hold ⌥ with `withAlt`.
 */
export async function altDrag(page: Page, source: Locator, target: Locator, frac = 0.5, during?: () => Promise<void>) {
  await withAlt(page, async () => {
    const d = await startDrag(page, source);
    await d.over(target, frac);
    await during?.();
    await d.drop();
  });
}

export async function undo(page: Page) {
  await blur(page);
  await page.keyboard.press(`${await modKey(page)}+z`);
}

/** Account menu → an item ("Sign out", "Sign out of all devices", "Settings"). */
export async function accountMenu(page: Page, item: string): Promise<void> {
  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("menuitem", { name: item, exact: true }).click();
}

/** Account menu → "Settings", then the settings dialog's section `section` ("Tasks", "Reminders", "Account", …). */
export async function openSettings(page: Page, section: string): Promise<void> {
  await accountMenu(page, "Settings");
  await page.getByRole("dialog", { name: "Settings" }).getByRole("button", { name: section, exact: true }).click();
}

export const signInHeading = (page: Page) => page.getByRole("heading", { name: "Sign in" });

/**
 * `app_user.signup_source` of `email` (null when unset), read with psql as test/server-harness does: the
 * harness's container (`TESTDB_CONTAINER`), a psql on PATH, else the postgres image's.
 */
export function signupSource(email: string): string | null {
  const url = process.env[DATABASE_URL_ENV];
  if (!url) throw new Error("global-setup did not run");
  const sql = `SELECT coalesce(signup_source, '<null>') FROM app_user WHERE lower(email) = lower('${email.replace(/'/g, "''")}')`;
  const flags = ["-v", "ON_ERROR_STOP=1", "-At", "-c", sql];
  const container = process.env.TESTDB_CONTAINER;
  let out: string;
  if (container) {
    const u = new URL(url);
    const user = decodeURIComponent(u.username || "postgres");
    const db = decodeURIComponent(u.pathname.replace(/^\//, "") || "postgres");
    out = execFileSync("docker", ["exec", container, "psql", "-U", user, "-d", db, ...flags], { encoding: "utf8" });
  } else {
    try {
      out = execFileSync("psql", [url, ...flags], { encoding: "utf8" });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
      const u = new URL(url);
      if (["127.0.0.1", "localhost", "[::1]"].includes(u.hostname)) u.hostname = "host.docker.internal";
      out = execFileSync("docker", ["run", "--rm", "--add-host=host.docker.internal:host-gateway", "postgres:17", "psql", u.toString(), ...flags], { encoding: "utf8" });
    }
  }
  const value = out.trim();
  if (value === "") throw new Error(`no app_user for ${email}`);
  return value === "<null>" ? null : value;
}

export const databaseNames = (page: Page) =>
  page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name));

/** Whether a `kind` row in the device's storage (IndexedDB `todopia`, store `entities`) carries `text`. "synced" is the server's word; the row is written a moment later. */
export const onDevice = (page: Page, kind: "task" | "user_settings", text: string): Promise<boolean> =>
  page.evaluate(
    ([kind, text]) =>
      new Promise<boolean>((resolve) => {
        const open = indexedDB.open("todopia");
        open.onerror = () => resolve(false);
        open.onsuccess = () => {
          const db = open.result;
          const all = db.transaction("entities").objectStore("entities").getAll();
          all.onerror = () => resolve(false);
          all.onsuccess = () => {
            const rows = all.result as { kind: string; data: Uint8Array | null }[];
            db.close();
            resolve(rows.some((r) => r.kind === kind && r.data !== null && new TextDecoder().decode(r.data).includes(text)));
          };
        };
      }),
    [kind, text] as const,
  );

interface Mail {
  to: string;
  subject: string;
  text: string;
}

/** Every captured mail to `email` whose subject starts with `subject`, oldest first. */
export function mailsTo(email: string, subject: string): Mail[] {
  const file = process.env[MAIL_FILE_ENV];
  if (!file) throw new Error(`${MAIL_FILE_ENV} is not set: global-setup did not run`);
  let raw: string;
  try {
    raw = readFileSync(file, "utf8");
  } catch {
    return []; // nothing sent yet
  }
  return raw
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l) as Mail)
    .filter((m) => m.to === email && m.subject.startsWith(subject));
}

/** The "123 456" code of the newest mail to `email` with that subject, once it arrived. */
export async function waitForCode(email: string, subject: string): Promise<{ code: string }> {
  let code: string | undefined;
  await expect
    .poll(() => (code = /\b(\d{3} \d{3})\b/.exec(mailsTo(email, subject).at(-1)?.text ?? "")?.[1]), { timeout: 10_000 })
    .toBeDefined();
  return { code: code! };
}

// The calendar (calendar.spec.ts, calendar-settings.spec.ts, schedule.spec.ts).

/** The calendar in the main area. */
export const calendar = (page: Page) => page.getByRole("region", { name: "Calendar" });
/** The calendar's toolbar (‹ › Today, the month, the view switch): in the top bar on a wide screen, at the calendar's top on a narrow one. */
export const calendarControls = (page: Page) => page.getByRole("group", { name: "Calendar controls" });

/** The ribbon's scroller (both axes). */
export const ribbon = (page: Page) => calendar(page).locator(".ribbon");

/** The grid card of the task titled `title` (its root: the checkbox and the open button). */
export const card = (page: Page, title: string) => calendar(page).locator(".card").filter({ hasText: title });

/** The header (all-day lane) bar of the task titled `title`. */
export const bar = (page: Page, title: string) => calendar(page).locator(".bar").filter({ hasText: title });

/** The day column of an ISO date (`.day[data-date]`). */
export const dayColumn = (page: Page, date: string) => calendar(page).locator(`.day[data-date="${date}"]`);

/** Today's ISO date on this browser's clock. */
export const todayIso = (page: Page) =>
  page.evaluate(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  });

/** `iso` moved by `n` days. */
export function addDays(iso: string, n: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** ISO weekday of an ISO date: 1 Monday … 7 Sunday. */
export const isoWeekday = (iso: string) => ((new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;

/**
 * The ribbon's geometry now: the ISO date whose column starts at the left edge of the days area
 * (`undefined` while the scroll is between two day edges), the column width and the number of
 * days that fill the width.
 */
export function ribbonState(page: Page): Promise<{ left: string | undefined; colW: number; days: number }> {
  return ribbon(page).evaluate((el) => {
    const gutter = parseFloat((el as HTMLElement).style.getPropertyValue("--gutter-w"));
    // The days area's width over its columns (ADR 0075: a fraction of a px); 0 before the ribbon is first shown.
    const canvas = el.querySelector<HTMLElement>(".canvas");
    const colW = canvas ? parseFloat(canvas.querySelector<HTMLElement>(".days")!.style.width) / parseFloat(canvas.style.getPropertyValue("--canvas-days")) || 0 : 0;
    if (!(colW > 0)) return { left: undefined, colW: 0, days: 0 };
    const edge = el.getBoundingClientRect().left + gutter;
    const cell = [...el.querySelectorAll<HTMLElement>(".date-cell[data-date]")].find(
      (c) => Math.abs(c.getBoundingClientRect().left - edge) < 1,
    );
    return { left: cell?.dataset.date, colW, days: Math.round((el.clientWidth - gutter) / colW) };
  });
}

/** The ISO date on the left edge, once the ribbon has settled on a day edge. */
export const leftDate = async (page: Page) => (await ribbonState(page)).left;

// The selection and its keys (M4c: selection.spec.ts, calendar-keys.spec.ts).

/** The sidebar's selected task slot (the tint of the task the keys act on). */
export const selectedRow = (page: Page) => sidebar(page).locator("[data-task-id].selected");

/**
 * A click with the selection's toggle modifier (multi-selection, ADR 0023): ⌘ on a Mac, Ctrl elsewhere.
 * `ControlOrMeta` resolves on the host the way the app's `isApplePlatform()` does (`modKey`). The press
 * selects; the click opens nothing. A frame passes before it returns.
 */
export async function modClick(page: Page, locator: Locator): Promise<void> {
  await locator.click({ modifiers: ["ControlOrMeta"] });
  await frame(page); // the set's tint and the bar settle before the next press, as with `pressKeys`
}

/** The selection bar (a toolbar; mounted, and shown from two items on). */
export const selectionBar = (page: Page) => page.getByRole("toolbar", { name: "Selection" });

/**
 * The number the selection bar shows ("3 selected"); 0 while the bar is not shown (fewer than two items,
 * or its chunk not mounted yet), so a poll waits for it.
 */
export function selectedCount(page: Page): Promise<number> {
  return page.evaluate(() => {
    const bar = document.querySelector<HTMLElement>('[role="toolbar"][aria-label="Selection"]');
    if (!bar?.classList.contains("open")) return 0;
    return Number(/^(\d+) selected/.exec(bar.querySelector(".count")?.textContent ?? "")?.[1] ?? 0);
  });
}

/**
 * Presses each key in turn, a frame between them: a key's command and the DOM it changes (the
 * selection's tint, the focused row) settle before the next one is read, as a person's pace does.
 */
export async function pressKeys(page: Page, keys: string[]): Promise<void> {
  for (const key of keys) {
    await page.keyboard.press(key);
    await frame(page);
  }
}

/** Focuses the open button of the calendar's card or header bar of the task titled `title` (found by its accessible name's prefix). */
export async function focusCard(page: Page, title: string): Promise<Locator> {
  const escaped = title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const button = calendar(page).getByRole("button", { name: new RegExp(`^${escaped},`) });
  await button.focus();
  await expect(button).toBeFocused();
  return button;
}

// Tasks written by the server rather than through the UI (work.spec.ts): the user's other
// device, as far as the page can tell. Hundreds of scheduled tasks through the editor's panel would
// take minutes; these are protobuf pushes to the real server's `POST /sync/push`, and the page
// receives them as deltas over its WebSocket.

/** A timed task on the page's wall clock: the ISO `date`, from `minute` of that day for `dur` minutes. */
export interface TimedSlot {
  date: string;
  minute: number;
  dur: number;
}

/** The instants of `slots` on the page's wall clock (its time zone), and that zone. */
async function wallInstants(page: Page, slots: TimedSlot[]): Promise<{ zone: string; at: Array<{ start: number; end: number }> }> {
  return page.evaluate((slots) => {
    const ms = (date: string, minute: number) => {
      const [y, m, d] = date.split("-").map(Number) as [number, number, number];
      return new Date(y, m - 1, d, 0, minute).getTime();
    };
    return {
      zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      at: slots.map((s) => ({ start: ms(s.date, s.minute), end: ms(s.date, s.minute + s.dur) })),
    };
  }, slots);
}

/** Headers every HTTP sync request carries: without its protocol the server answers 426 (ADR 0022). */
export const SYNC_HEADERS = { "X-TP-Protocol": String(PROTOCOL_VERSION) };

/**
 * Applies `mutations` through the real server as the page's user (the context's request API carries
 * its session cookie), 50 a push: the server applies a push in one transaction with a savepoint per
 * mutation, and more than 64 of those overflow Postgres' subtransaction cache. Every one must be acked.
 */
export async function pushMutations(page: Page, workspaceId: string, mutations: Mutation[]): Promise<void> {
  for (let i = 0; i < mutations.length; i += 50) {
    const push = create(PushSchema, { workspaceId, mutations: mutations.slice(i, i + 50) });
    const res = await page.request.post(`/sync/push?ws=${workspaceId}`, {
      headers: { ...SYNC_HEADERS, "Content-Type": "application/x-protobuf" },
      data: Buffer.from(toBinary(PushSchema, push)),
    });
    expect(res.status()).toBe(200);
    const result = fromBinary(PushResultSchema, new Uint8Array(await res.body()));
    const rejected = result.results.filter((r) => r.result.case !== "ack");
    expect(rejected, "every seeded mutation is acked").toEqual([]);
  }
}

/** The id of the Inbox (its sidebar row's `data-list-id`). */
export const inboxListId = async (page: Page) => (await listRow(page, "Inbox").getAttribute("data-list-id"))!;

// Task covers (covers.spec.ts and work.spec.ts, task cover spec §11.2).

/** Which of a seeded set of tasks carry a cover: every `every`-th (default 8), from a pool of `photos` distinct photos (default 20). */
export interface CoverSeed {
  every?: number;
  photos?: number;
}

/**
 * Photo `k` of a pool: one of the six fixture images (`e2e/fixtures/covers`) under its own `ixid`, so a pool of
 * 20 is 20 distinct URLs (20 downloads and decodes) that `routeUnsplashImages` answers from six files.
 */
export function seededCover(k: number): TaskCover {
  const photos = fixturePhotos();
  const p = photos[k % photos.length]!;
  return create(TaskCoverSchema, {
    source: CoverSource.UNSPLASH,
    ref: fixtureRaw(p.n, `seed${k}`),
    color: p.color,
    focusX: p.focusX,
    focusY: p.focusY,
    photoId: `${p.id}-${k}`,
    authorName: p.authorName,
    authorUsername: p.authorUsername,
  });
}

/**
 * The cover load of `work.spec.ts` (spec §11.2): one task in eight, 20 distinct photos.
 */
export const WORK_COVER: CoverSeed = { every: 8, photos: 20 };

/** The cover of seeded task `i` under `seed`, or undefined. */
export function coverOfSeeded(i: number, seed: CoverSeed | undefined): TaskCover | undefined {
  if (seed === undefined) return undefined;
  const every = seed.every ?? 8;
  return i % every === 0 ? seededCover(Math.floor(i / every) % (seed.photos ?? 20)) : undefined;
}

function buildTimedTaskMutations(
  listId: string,
  slots: TimedSlot[],
  wall: { zone: string; at: Array<{ start: number; end: number }> },
  prefix = "Task",
  cover?: CoverSeed,
): Mutation[] {
  const perDay = new Map<string, number>();
  let sortKey: string | null = null;
  return slots.map((slot, i) => {
    const id = uuidv7();
    const n = (perDay.get(slot.date) ?? 0) + 1;
    perDay.set(slot.date, n);
    sortKey = keyBetween(sortKey, null);
    const cov = coverOfSeeded(i, cover);
    return create(MutationSchema, {
      clientMutId: uuidv7(),
      id,
      entity: EntityKind.TASK,
      op: Op.CREATE,
      patch: {
        case: "task",
        value: create(TaskSchema, {
          id,
          listId,
          title: `${prefix} ${slot.date} #${n}`,
          status: TaskStatus.TODO,
          sortKey,
          scheduleKind: ScheduleKind.TIMED,
          startAt: timestampFromMs(wall.at[i]!.start),
          endAt: timestampFromMs(wall.at[i]!.end),
          tz: wall.zone,
          cover: cov,
        }),
      },
      mask: { paths: ["list_id", "title", "status", "priority", "schedule_kind", "sort_key", "start_at", "end_at", "tz", ...(cov === undefined ? [] : ["cover"])] },
    });
  });
}

/**
 * Creates one timed task per slot in the Inbox, through the server (`pushMutations`); titled
 * `${prefix} ${date} #${n}` (n counts within the day); `cover` gives some of them a cover (`CoverSeed`). Returns the
 * tasks' ids, in slot order.
 */
export async function createTimedTasks(page: Page, workspaceId: string, slots: TimedSlot[], prefix = "Task", cover?: CoverSeed): Promise<string[]> {
  const listId = await inboxListId(page);
  const wall = await wallInstants(page, slots);
  const mutations = buildTimedTaskMutations(listId, slots, wall, prefix, cover);
  await pushMutations(page, workspaceId, mutations);
  return mutations.map((m) => m.id);
}

/** Same as `createTimedTasks`, written straight into Postgres via `devSeed` before bootstrap. */
export async function devCreateTimedTasks(page: Page, account: DevAccount, slots: TimedSlot[], prefix = "Task", cover?: CoverSeed): Promise<string[]> {
  const wall = await wallInstants(page, slots);
  const mutations = buildTimedTaskMutations(account.inboxId, slots, wall, prefix, cover);
  devSeed(account.workspaceId, mutations);
  return mutations.map((m) => m.id);
}

/** Creates an all-day task titled `title` in the Inbox from the ISO date `from` to `to` (inclusive), through the server. Returns its id. */
export async function createAllDayTask(
  page: Page,
  workspaceId: string,
  title: string,
  from: string,
  to = from,
  /** All-day reminders (M5c): days before the start and the minute of that day. */
  reminders: Array<{ daysBefore: number; minute: number }> = [],
): Promise<string> {
  const listId = await inboxListId(page);
  const id = uuidv7();
  await pushMutations(page, workspaceId, [
    create(MutationSchema, {
      clientMutId: uuidv7(),
      id,
      entity: EntityKind.TASK,
      op: Op.CREATE,
      patch: {
        case: "task",
        value: create(TaskSchema, {
          id,
          listId,
          title,
          status: TaskStatus.TODO,
          sortKey: keyBetween(null, null),
          scheduleKind: ScheduleKind.ALL_DAY,
          startDate: from,
          endDate: to,
          reminders: reminders.map((d) => create(ReminderSchema, { kind: { case: "day", value: create(DayReminderSchema, d) } })),
        }),
      },
      mask: { paths: ["list_id", "title", "status", "priority", "schedule_kind", "sort_key", "start_date", "end_date", ...(reminders.length === 0 ? [] : ["reminders"])] },
    }),
  ]);
  return id;
}

/** Moves the timed task `id` to `slot` through the server (one UPDATE of its schedule, as a drag on another device would). */
export async function moveTimedTask(page: Page, workspaceId: string, id: string, slot: TimedSlot): Promise<void> {
  const { zone, at } = await wallInstants(page, [slot]);
  const task = create(TaskSchema, { id, startAt: timestampFromMs(at[0]!.start), endAt: timestampFromMs(at[0]!.end), tz: zone });
  await pushMutations(page, workspaceId, [
    create(MutationSchema, {
      clientMutId: uuidv7(),
      id,
      entity: EntityKind.TASK,
      op: Op.UPDATE,
      patch: { case: "task", value: task },
      mask: { paths: ["start_at", "end_at", "tz"] },
    }),
  ]);
}

function weekSlots(from: string, total = 500): TimedSlot[] {
  const slots: TimedSlot[] = [];
  for (let d = 0; d < 7; d++) {
    const count = Math.floor(total / 7) + (d < total % 7 ? 1 : 0);
    for (let i = 0; i < count; i++) {
      slots.push({ date: addDays(from, d), minute: (i * 97 + d * 13) % (24 * 60 - 60), dur: 15 + ((i * 7) % 4) * 15 });
    }
  }
  return slots;
}

/**
 * The calendar's stress load (spec M3a §10.2): `total` timed tasks spread over the 7 days from the
 * ISO `from` (72 or 71 a day for 500), 15 to 60 minutes long, overlapping, at the same times as the
 * calendar's browser harness (`test/calendar-harness.ts` `seedDays`), written straight into Postgres
 * via `devSeed` before bootstrap. Returns each task's id and slot, in creation order. `cover` covers some of
 * them (`CoverSeed`: one in eight by default, 20 photos).
 */
export async function devSeedWeek(page: Page, account: DevAccount, from: string, total = 500, cover?: CoverSeed): Promise<Array<{ id: string } & TimedSlot>> {
  const slots = weekSlots(from, total);
  const ids = await devCreateTimedTasks(page, account, slots, "Task", cover);
  return slots.map((s, i) => ({ id: ids[i]!, ...s }));
}

// The command palette's load (work.spec.ts).

const SEED_WORDS = [
  "budget", "report", "garden", "invoice", "travel", "dentist", "groceries", "launch", "review", "roadmap", "contract", "workshop",
  "photos", "taxes", "recipe", "podcast", "standup", "backup", "renew", "plumber", "birthday", "slides", "migrate", "survey",
];

/** The title of seeded task `i` (`seedTasks`): two words from a fixed list and a unique token, "budget garden n00042". */
export const seededTitle = (i: number) =>
  `${SEED_WORDS[i % SEED_WORDS.length]} ${SEED_WORDS[(i * 7 + 3) % SEED_WORDS.length]} n${String(i).padStart(5, "0")}`;

/** The words `seededTitle` draws from. */
export const SEEDED_WORDS: readonly string[] = SEED_WORDS;

export interface SeedOptions {
  /** Creates this many tags (`seededTag(k)`) and tags task `i` with tag `i % tags` (a link each). Default 0: no tags. */
  tags?: number;
  /** The fraction (0..1) of the tasks created done, spread evenly through the sequence. Default 0. */
  done?: number;
  /** The fraction (0..1) of the tasks created in the backlog (`status: backlog`, M5a), spread evenly; a done one is not. Default 0. */
  backlog?: number;
  /**
   * M5b (R15): a `share` (0..1) of the tasks, spread evenly, are 30-minute timed series instead (the other options
   * leave them out): task k of them starts on `from` (an ISO day, default today) plus k mod 7 at 08:00 plus k mod 10 hours,
   * with `rrules[k mod rrules.length]` (due mode), so the series cards of the week are on screen.
   */
  repeat?: { share: number; rrules: string[]; from?: string };
  /** Task cover: some of the tasks (`CoverSeed`: every 8th by default) carry a cover (the other options leave series out of it). */
  cover?: CoverSeed;
}

/** The name of seeded tag `k` (`seedTasks` with `tags`): "seedtag07". */
export const seededTag = (k: number) => `seedtag${String(k).padStart(2, "0")}`;

async function buildSeedTaskMutations(
  listId: string,
  n: number,
  options: SeedOptions,
  resolveWall: (slots: TimedSlot[]) => Promise<{ zone: string; at: Array<{ start: number; end: number }> }>,
  resolveToday: () => Promise<string>,
): Promise<{ titles: string[]; mutations: Mutation[] }> {
  const tagCount = options.tags ?? 0;
  // A link's id is a UUIDv5, a lazy chunk in the app (`core/uuid5-chunk`).
  await loadUuid5();
  const doneShare = Math.min(Math.max(options.done ?? 0, 0), 1);
  const backlogShare = Math.min(Math.max(options.backlog ?? 0, 0), 1);
  let sortKey: string | null = null;
  const titles: string[] = [];
  const tagIds: string[] = [];
  let tagKey: string | null = null;
  const tagMutations = Array.from({ length: tagCount }, (_, k) => {
    const mutation = createTag({ name: seededTag(k), color: HUES[k % HUES.length]!, sortKey: (tagKey = keyBetween(tagKey, null)) });
    mutation.clientMutId = uuidv7();
    tagIds.push(mutation.id);
    return mutation;
  });
  const repeat = options.repeat;
  const repeatShare = Math.min(Math.max(repeat?.share ?? 0, 0), 1);
  const isSeries = (i: number) => repeat !== undefined && Math.floor((i + 1) * repeatShare) > Math.floor(i * repeatShare);
  const seriesCount = repeat === undefined ? 0 : Math.floor(n * repeatShare);
  const from = repeat?.from ?? (seriesCount > 0 ? await resolveToday() : "");
  const seriesSlots: TimedSlot[] = Array.from({ length: seriesCount }, (_, k) => ({ date: addDays(from, k % 7), minute: 8 * 60 + (k % 10) * 60, dur: 30 }));
  const seriesAt = seriesCount === 0 ? undefined : await resolveWall(seriesSlots);
  let seriesIndex = 0;
  const taskMutations = Array.from({ length: n }, (_, i) => {
    const id = uuidv7();
    const title = seededTitle(i);
    titles.push(title);
    sortKey = keyBetween(sortKey, null);
    if (repeat !== undefined && seriesAt !== undefined && isSeries(i)) {
      const k = seriesIndex++;
      return [
        create(MutationSchema, {
          clientMutId: uuidv7(),
          id,
          entity: EntityKind.TASK,
          op: Op.CREATE,
          patch: {
            case: "task",
            value: create(TaskSchema, {
              id,
              listId,
              title,
              status: TaskStatus.TODO,
              sortKey,
              scheduleKind: ScheduleKind.TIMED,
              startAt: timestampFromMs(seriesAt.at[k]!.start),
              endAt: timestampFromMs(seriesAt.at[k]!.end),
              tz: seriesAt.zone,
              rrule: repeat.rrules[k % repeat.rrules.length]!,
              repeatMode: RepeatMode.DUE,
            }),
          },
          mask: { paths: ["list_id", "title", "status", "priority", "schedule_kind", "sort_key", "start_at", "end_at", "tz", "rrule", "repeat_mode"] },
        }),
      ];
    }
    const done = Math.floor(((i + 1) * doneShare)) > Math.floor(i * doneShare);
    const backlog = !done && Math.floor((i + 1) * backlogShare) > Math.floor(i * backlogShare);
    const cov = coverOfSeeded(i, options.cover);
    const task = create(MutationSchema, {
      clientMutId: uuidv7(),
      id,
      entity: EntityKind.TASK,
      op: Op.CREATE,
      patch: {
        case: "task",
        value: create(TaskSchema, {
          id,
          listId,
          title,
          descriptionMd: i % 5 === 0 ? `Notes on ${SEED_WORDS[(i + 5) % SEED_WORDS.length]}: check it before Friday.` : "",
          status: done ? TaskStatus.DONE : backlog ? TaskStatus.BACKLOG : TaskStatus.TODO,
          sortKey,
          scheduleKind: ScheduleKind.NONE,
          cover: cov,
        }),
      },
      mask: { paths: ["list_id", "title", "description_md", "status", "priority", "schedule_kind", "sort_key", ...(cov === undefined ? [] : ["cover"])] },
    });
    if (tagCount === 0) return [task];
    const link = addTag(id, tagIds[i % tagCount]!);
    link.clientMutId = uuidv7();
    return [task, link];
  }).flat();
  return { titles, mutations: [...tagMutations, ...taskMutations] };
}

/**
 * Creates `n` unscheduled tasks in the Inbox through the server (`pushMutations`, the user's other
 * device as far as the page can tell), titled `seededTitle(i)`, one in five with a short
 * description. Options: `tags` (tags and one link per task), `done` (a fraction of the tasks
 * done; the server sets their `completed_at` to now, `ageDone` moves it back), `backlog` (a
 * fraction in the backlog) and `cover` (every 8th task, by default, with one of 20 photos). Returns the titles,
 * in creation order.
 */
export async function seedTasks(page: Page, workspaceId: string, n: number, options: SeedOptions = {}): Promise<string[]> {
  const listId = await inboxListId(page);
  const { titles, mutations } = await buildSeedTaskMutations(listId, n, options, (slots) => wallInstants(page, slots), () => todayIso(page));
  await pushMutations(page, workspaceId, mutations);
  return titles;
}

/**
 * Same as `seedTasks`, written straight into Postgres via `worker dev-seed` (COPY in one transaction,
 * no change rows) before the client bootstraps. Pass `page` when `options.repeat` needs the page's clock.
 */
export async function devSeedTasks(account: DevAccount, n: number, options: SeedOptions = {}, page?: Page): Promise<string[]> {
  const { titles, mutations } = await buildSeedTaskMutations(
    account.inboxId,
    n,
    options,
    (slots) => {
      if (!page) throw new Error("devSeedTasks with repeat requires a page for wallInstants");
      return wallInstants(page, slots);
    },
    () => {
      if (!page) throw new Error("devSeedTasks with repeat requires a page for todayIso");
      return todayIso(page);
    },
  );
  devSeed(account.workspaceId, mutations);
  return titles;
}

/**
 * `worker dev-age-done` (never in prod): moves the completion of the workspace's done tasks `days`
 * days into the past without a change row, so a client that bootstraps later sees them old (the
 * archive tests of M4b). Returns how many tasks it aged.
 */
export function ageDone(workspaceId: string, days: number): number {
  const bin = process.env[WORKER_BIN_ENV];
  const databaseUrl = process.env[DATABASE_URL_ENV];
  if (!bin || !databaseUrl) throw new Error("global-setup did not run");
  const out = execFileSync(bin, ["dev-age-done", "--workspace", workspaceId, "--days", String(days)], {
    env: { PATH: process.env.PATH ?? "", TP_ENV: "dev", DATABASE_URL: databaseUrl },
    stdio: "pipe",
    encoding: "utf8",
  });
  return Number(/^aged (\d+) done tasks/.exec(out)?.[1] ?? NaN);
}

// The backlog and the trash (M5a: backlog.spec.ts, trash.spec.ts, work.spec.ts).

/** The backlog panel (the sidebar's mode: its `aside` is named "Backlog"). */
export const backlogPanel = (page: Page) => page.getByRole("complementary", { name: "Backlog" });

/** The backlog's task rows (every slot holding a task, subtasks too). */
export const backlogRows = (page: Page) => backlogPanel(page).locator("[data-task-id]");

/** The backlog row of the task titled `title` (the slot holding its title button). */
export const backlogRow = (page: Page, title: string) =>
  backlogRows(page).filter({ has: page.getByRole("button", { name: title, exact: true }) });

/** `g b` from where a person types it (focus not in a text field): the backlog is shown, its × focused. */
export async function openBacklog(page: Page): Promise<void> {
  await pressKeys(page, ["g", "b"]);
  await expect(backlogPanel(page)).toBeVisible();
}

/** The trash panel. */
export const trashPanel = (page: Page) => page.getByRole("complementary", { name: "Trash" });

/** `g t`: the trash is shown. */
export async function openTrash(page: Page): Promise<void> {
  await pressKeys(page, ["g", "t"]);
  await expect(trashPanel(page)).toBeVisible();
}

/** The trash entry (a list item) whose title contains `title`. */
export const trashEntry = (page: Page, title: string) => trashPanel(page).getByRole("listitem").filter({ hasText: title });

/** The notice (toast) saying `text`. */
export const notice = (page: Page, text: string) => page.getByText(text, { exact: true });

/**
 * Creates the list `name` (top level, the first hue) with `tasks` tasks titled `${name} ${i}` through
 * the server (`pushMutations`). Returns the list's id and the tasks' ids.
 */
export async function seedList(page: Page, workspaceId: string, name: string, tasks: number): Promise<{ listId: string; taskIds: string[] }> {
  const list = createListMutation({ name, parentId: null, color: HUES[0]!, sortKey: keyBetween(null, null) });
  list.clientMutId = uuidv7();
  let sortKey: string | null = null;
  const taskMutations = Array.from({ length: tasks }, (_, i) => {
    const m = createTaskMutation({ listId: list.id, title: `${name} ${i + 1}`, sortKey: (sortKey = keyBetween(sortKey, null)) });
    m.clientMutId = uuidv7();
    return m;
  });
  await pushMutations(page, workspaceId, [list, ...taskMutations]);
  return { listId: list.id, taskIds: taskMutations.map((m) => m.id) };
}

/** Deletes each of `items` through the server, one trash batch per root, as another device would. */
export async function trashThroughServer(page: Page, workspaceId: string, items: Array<{ kind: "list" | "task"; id: string }>): Promise<void> {
  await pushMutations(
    page,
    workspaceId,
    items.map((x) =>
      create(MutationSchema, {
        clientMutId: uuidv7(),
        id: x.id,
        entity: x.kind === "list" ? EntityKind.LIST : EntityKind.TASK,
        op: Op.DELETE,
        trashBatchId: uuidv7(),
      }),
    ),
  );
}

/**
 * Puts `n` trash batches into the account through the server: `n` Inbox tasks titled `${prefix} ${i}`,
 * each deleted in its own batch. Returns the titles.
 */
export async function seedTrash(page: Page, workspaceId: string, n: number, prefix = "Trashed"): Promise<string[]> {
  const listId = await inboxListId(page);
  let sortKey: string | null = null;
  const tasks = Array.from({ length: n }, (_, i) => {
    const m = createTaskMutation({ listId, title: `${prefix} ${i + 1}`, sortKey: (sortKey = keyBetween(sortKey, null)) });
    m.clientMutId = uuidv7();
    return m;
  });
  await pushMutations(page, workspaceId, tasks);
  await trashThroughServer(page, workspaceId, tasks.map((m) => ({ kind: "task", id: m.id })));
  return tasks.map((_, i) => `${prefix} ${i + 1}`);
}

// Repeating tasks (M5b: repeat.spec.ts, work.spec.ts).

export interface SeriesOptions {
  /** The list the series is in (default the Inbox). */
  listId?: string;
  /** Timed reminders, minutes before the start (M5c). */
  reminders?: number[];
  /** The first occurrence: an ISO day (all-day) or, with `timed`, the day and the time of it. */
  from: string;
  rrule: string;
  /** `completion` repeats from the completion day (default `due`). */
  mode?: "due" | "completion";
  /** A timed series: its start minute of the day and length in minutes; without it the series is all-day. */
  timed?: { minute: number; dur: number };
  /** Another zone for a timed series than the page's (the zone its occurrences keep their wall clock in). */
  tz?: string;
  /** Excluded dates (ISO). */
  exdates?: string[];
}

/** A repeating task titled `title` in the Inbox, through the server (the user's other device). Returns its id. */
export async function createSeries(page: Page, workspaceId: string, title: string, o: SeriesOptions): Promise<string> {
  const listId = o.listId ?? (await inboxListId(page));
  const id = uuidv7();
  const timed = o.timed;
  const wall = timed === undefined ? undefined : await wallInstants(page, [{ date: o.from, minute: timed.minute, dur: timed.dur }]);
  const schedule =
    timed === undefined || wall === undefined
      ? { scheduleKind: ScheduleKind.ALL_DAY, startDate: o.from, endDate: o.from }
      : { scheduleKind: ScheduleKind.TIMED, startAt: timestampFromMs(wall.at[0]!.start), endAt: timestampFromMs(wall.at[0]!.end), tz: o.tz ?? wall.zone };
  await pushMutations(page, workspaceId, [
    create(MutationSchema, {
      clientMutId: uuidv7(),
      id,
      entity: EntityKind.TASK,
      op: Op.CREATE,
      patch: {
        case: "task",
        value: create(TaskSchema, {
          id,
          listId,
          title,
          status: TaskStatus.TODO,
          sortKey: keyBetween(null, null),
          rrule: o.rrule,
          repeatMode: o.mode === "completion" ? RepeatMode.COMPLETION : RepeatMode.DUE,
          exdates: o.exdates ?? [],
          reminders: (o.reminders ?? []).map((beforeMin) => create(ReminderSchema, { kind: { case: "beforeMin", value: beforeMin } })),
          ...schedule,
        }),
      },
      mask: {
        paths: [
          "list_id", "title", "status", "priority", "schedule_kind", "sort_key", "rrule", "repeat_mode", "exdates",
          ...(o.reminders === undefined ? [] : ["reminders"]),
          ...(timed === undefined ? ["start_date", "end_date"] : ["start_at", "end_at", "tz"]),
        ],
      },
    }),
  ]);
  return id;
}

/** The first occurrences of `devSeedSeries`'s `n` series from the ISO `from`: a day of the week, 06:00 to 17:00, 30 minutes. */
export function seriesSlots(from: string, n: number): TimedSlot[] {
  return Array.from({ length: n }, (_, k) => ({
    date: addDays(from, k % 7),
    minute: 6 * 60 + (k % 12) * 60,
    dur: 30,
  }));
}

async function buildSeriesMutations(page: Page, listId: string, from: string, n: number): Promise<Mutation[]> {
  const rules = ["FREQ=DAILY", "FREQ=WEEKLY", "FREQ=WEEKLY;INTERVAL=2", "FREQ=MONTHLY", "FREQ=YEARLY"];
  const slots = seriesSlots(from, n);
  const wall = await wallInstants(page, slots);
  let sortKey: string | null = null;
  return slots.map((_, k) => {
    const id = uuidv7();
    sortKey = keyBetween(sortKey, null);
    return create(MutationSchema, {
      clientMutId: uuidv7(),
      id,
      entity: EntityKind.TASK,
      op: Op.CREATE,
      patch: {
        case: "task",
        value: create(TaskSchema, {
          id,
          listId,
          title: `Series ${String(k).padStart(2, "0")}`,
          status: TaskStatus.TODO,
          sortKey,
          scheduleKind: ScheduleKind.TIMED,
          startAt: timestampFromMs(wall.at[k]!.start),
          endAt: timestampFromMs(wall.at[k]!.end),
          tz: wall.zone,
          rrule: rules[k % rules.length]!,
          repeatMode: RepeatMode.DUE,
          exdates: [],
        }),
      },
      mask: {
        paths: ["list_id", "title", "status", "priority", "schedule_kind", "sort_key", "rrule", "repeat_mode", "exdates", "start_at", "end_at", "tz"],
      },
    });
  });
}

/**
 * The calendar's series load (spec M5b §11.2): `n` timed series starting on the days from the ISO `from`, in the
 * mix of the budget (a fifth daily, two fifths weekly, two fifths monthly or yearly), a few hours apart, written
 * straight into Postgres via `devSeed` before bootstrap. Returns the ids.
 */
export async function devSeedSeries(page: Page, account: DevAccount, from: string, n = 50): Promise<string[]> {
  const mutations = await buildSeriesMutations(page, account.inboxId, from, n);
  devSeed(account.workspaceId, mutations);
  return mutations.map((m) => m.id);
}

/** The cards of the series titled `title` on the calendar (a series' current card and its faded upcoming ones: `.virtual`). */
export const calendarCards = (page: Page, title: string) =>
  calendar(page).locator(".card").filter({ has: page.locator("button[data-occurrence]") }).filter({ hasText: title });

/** The card of `title` on the ISO `date`. */
export const cardOn = (page: Page, date: string, title: string) => dayColumn(page, date).locator(".card").filter({ hasText: title });

/** Opens the date panel of the open editor from its schedule chip. */
export async function openDatePanel(page: Page): Promise<Locator> {
  const panel = schedulePanel(page);
  if (!(await panel.isVisible())) {
    await scheduleChip(compactEditor(page).or(fullEditor(page))).click();
    await expect(panel).toBeVisible();
  }
  return panel;
}

/** Picks `label` ("Daily", "Weekly on Monday", "Custom…", "None") from the open date panel's Repeat menu. */
export async function setRepeatPreset(page: Page, label: string): Promise<void> {
  const panel = await openDatePanel(page);
  await panel.getByRole("button", { name: /^Repeat: / }).click();
  await page.getByRole("menu").locator("[role^=menuitem]").filter({ hasText: label }).first().click();
}

/** Answers the open question dialog (`ui.ask`) with the choice named `label` ("Only this recurrence", "Cancel"). */
export async function answerAsk(page: Page, label: string): Promise<void> {
  const dialog = page.getByRole("dialog").filter({ has: page.getByRole("button", { name: "Cancel", exact: true }) });
  await dialog.getByRole("button", { name: label, exact: true }).click();
  await expect(dialog).toHaveCount(0);
}

// Reminders and Web Push (M5c: reminders.spec.ts). Spec A38: a real push service
// is the owner's manual check; here `subscribe` is stubbed, the server's transport appends each push to a
// capture file (`TP_PUSH_CAPTURE_FILE`), `worker dev-reminders-due` makes a task's rows due, and Chromium's
// DevTools protocol delivers a push to the real service worker.

/**
 * Stubs push in a browser context, before its pages exist. The page sees `Notification.permission` as
 * "default" until `requestPermission()` is called, which then answers "granted" (or, with `denied`,
 * "denied" throughout); the context's real permission is granted for `granted`, so the service worker
 * may show notifications. `PushManager.prototype.subscribe` / `getSubscription` answer a subscription on
 * an fcm.googleapis.com endpoint with a real P-256 key and a 16-byte secret, kept in `localStorage`
 * until `unsubscribe()`.
 */
export async function stubPush(context: BrowserContext, o: { permission?: "granted" | "denied" } = {}): Promise<void> {
  const permission = o.permission ?? "granted";
  if (permission === "granted") await context.grantPermissions(["notifications"], { origin: AUTH_ORIGIN });
  await context.addInitScript((permission) => {
    const SUB = "__tp_stub_push";
    const PERM = "__tp_stub_permission";
    const read = (k: string) => {
      try {
        return localStorage.getItem(k);
      } catch {
        return null;
      }
    };
    const write = (k: string, v: string | null) => {
      try {
        if (v === null) localStorage.removeItem(k);
        else localStorage.setItem(k, v);
      } catch {
        // blocked storage: the stub forgets, like the browser would
      }
    };
    const b64u = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    const unb64 = (s: string) => {
      const t = s.replace(/-/g, "+").replace(/_/g, "/");
      return Uint8Array.from(atob(t + "=".repeat((4 - (t.length % 4)) % 4)), (c) => c.charCodeAt(0));
    };

    Object.defineProperty(Notification, "permission", {
      configurable: true,
      get: () => (permission === "denied" ? "denied" : read(PERM) === "granted" ? "granted" : "default"),
    });
    Notification.requestPermission = async () => {
      if (permission === "denied") return "denied";
      // A browser prompts only for a user gesture (A23): a call outside one answers "default" and grants nothing.
      if (!navigator.userActivation?.isActive) return "default";
      write(PERM, "granted");
      return "granted";
    };

    interface Stored {
      endpoint: string;
      p256dh: string;
      auth: string;
      app: string;
    }
    const wrap = (s: Stored) => ({
      endpoint: s.endpoint,
      expirationTime: null,
      options: { userVisibleOnly: true, applicationServerKey: unb64(s.app).buffer },
      getKey: (name: string) => (name === "p256dh" ? unb64(s.p256dh).buffer : name === "auth" ? unb64(s.auth).buffer : null),
      unsubscribe: async () => {
        write(SUB, null);
        return true;
      },
    });
    const proto = PushManager.prototype as unknown as Record<string, unknown>;
    proto.subscribe = async function (opts?: PushSubscriptionOptionsInit) {
      const pair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
      const point = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
      const app = opts?.applicationServerKey;
      const appBytes =
        app === undefined || app === null || typeof app === "string"
          ? new Uint8Array()
          : app instanceof ArrayBuffer
            ? new Uint8Array(app)
            : new Uint8Array(app.buffer, app.byteOffset, app.byteLength);
      const stored: Stored = {
        endpoint: `https://fcm.googleapis.com/fcm/send/e2e-${b64u(crypto.getRandomValues(new Uint8Array(12)))}`,
        p256dh: b64u(point),
        auth: b64u(crypto.getRandomValues(new Uint8Array(16))),
        app: b64u(appBytes),
      };
      write(SUB, JSON.stringify(stored));
      return wrap(stored);
    };
    proto.getSubscription = async () => {
      const raw = read(SUB);
      return raw === null ? null : wrap(JSON.parse(raw) as Stored);
    };
  }, permission);
}

interface CapturedPush {
  endpoint: string;
  payload: Record<string, unknown>;
  ttl: number;
  urgency: string;
  topic: string;
}

/** Every push the server's capture transport has written so far, oldest first (all users of the run: filter by `payload.task`). */
export function capturedPushes(): CapturedPush[] {
  const file = process.env[PUSH_FILE_ENV];
  if (!file) throw new Error(`${PUSH_FILE_ENV} is not set: global-setup did not run`);
  let raw: string;
  try {
    raw = readFileSync(file, "utf8");
  } catch {
    return []; // nothing sent yet
  }
  return raw
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l) as CapturedPush);
}

/**
 * `worker dev-calendar-seed --email`: a connected Google account (work@example.com) with two shown calendars and five
 * days of meetings from today, written through the sync engine (ADR 0045). Run it before the page loads (the bootstrap
 * reads it) or reload after.
 */
export function devCalendarSeed(email: string): void {
  const bin = process.env[WORKER_BIN_ENV];
  const databaseUrl = process.env[DATABASE_URL_ENV];
  if (!bin || !databaseUrl) throw new Error("global-setup did not run");
  execFileSync(bin, ["dev-calendar-seed", "--email", email], {
    env: { PATH: process.env.PATH ?? "", TP_ENV: "dev", DATABASE_URL: databaseUrl },
    stdio: "pipe",
  });
}

/**
 * `worker dev-reminders-due --task`: makes the task's queued reminders due now and wakes the loop. A row the
 * apply has not queued yet (the mutation is still on its way) makes it report none, so it is tried again for
 * up to 10 s.
 */
export async function remindersDue(taskId: string): Promise<void> {
  const bin = process.env[WORKER_BIN_ENV];
  const databaseUrl = process.env[DATABASE_URL_ENV];
  if (!bin || !databaseUrl) throw new Error("global-setup did not run");
  for (let i = 0; i < 40; i++) {
    const out = execFileSync(bin, ["dev-reminders-due", "--task", taskId], {
      env: { PATH: process.env.PATH ?? "", TP_ENV: "dev", DATABASE_URL: databaseUrl },
      stdio: "pipe",
      encoding: "utf8",
    });
    if (!/^due 0 reminders$/m.test(out)) return;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`the server holds no reminder of task ${taskId}`);
}

/** What `deliverPush` installs in the worker's global scope: the push events seen and the promises they wait on. */
interface PushProbe {
  seen: number;
  pending: Promise<unknown>[];
}
type ProbedScope = typeof globalThis & {
  __tpPushProbe?: PushProbe;
  ExtendableEvent: { prototype: { type: string; waitUntil(p: Promise<unknown>): void } };
};

/**
 * Delivers `payload` to the page's service worker as a push (CDP `ServiceWorker.deliverPushMessage`) and resolves
 * once the worker has handled it: every promise its push handler passed to `waitUntil` (the `showNotification`)
 * has settled, or throws the handler's error. `deliverPushMessage` itself answers before the event is dispatched,
 * and Chromium's `getNotifications()` read while a `showNotification` is still in flight drops that notification
 * for good (its sync with the displayed set deletes a stored notification the platform does not show yet), so
 * `shownNotifications` must not run before this resolves.
 */
export async function deliverPush(page: Page, payload: Record<string, unknown>): Promise<void> {
  const script = `${AUTH_ORIGIN}/app/sw.js`;
  const worker =
    page.context().serviceWorkers().find((w) => w.url() === script) ??
    (await page.context().waitForEvent("serviceworker", { predicate: (w) => w.url() === script, timeout: 5_000 }));
  // A probe on `waitUntil` (the worker's own handlers call it through the prototype): counts push events and keeps their promises.
  const before = await worker.evaluate(() => {
    const scope = globalThis as ProbedScope;
    if (!scope.__tpPushProbe) {
      const probe: PushProbe = { seen: 0, pending: [] };
      const proto = scope.ExtendableEvent.prototype;
      const waitUntil = proto.waitUntil;
      proto.waitUntil = function (this: typeof proto, p: Promise<unknown>) {
        if (this.type === "push") {
          probe.seen++;
          probe.pending.push(Promise.resolve(p));
        }
        return waitUntil.call(this, p);
      };
      scope.__tpPushProbe = probe;
    }
    return scope.__tpPushProbe.seen;
  });
  const cdp = await page.context().newCDPSession(page);
  try {
    const registrationId = new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("no /app/ service worker registration")), 5_000);
      cdp.on("ServiceWorker.workerRegistrationUpdated", (e) => {
        const r = e.registrations.find((r) => r.scopeURL === `${AUTH_ORIGIN}/app/` && !r.isDeleted);
        if (r) {
          clearTimeout(timer);
          resolve(r.registrationId);
        }
      });
    });
    await cdp.send("ServiceWorker.enable"); // reports the registrations that exist
    await cdp.send("ServiceWorker.deliverPushMessage", { origin: AUTH_ORIGIN, registrationId: await registrationId, data: JSON.stringify(payload) });
  } finally {
    await cdp.detach().catch(() => {});
  }
  await worker.evaluate(async (before) => {
    const probe = (globalThis as ProbedScope).__tpPushProbe!;
    for (let i = 0; probe.seen === before && i < 100; i++) await new Promise((r) => setTimeout(r, 50));
    if (probe.seen === before) throw new Error("the service worker got no push event within 5 s");
    await Promise.all(probe.pending.splice(0)); // rejects with the handler's error
  }, before);
}

/** The notifications the `/app/` worker's registration is showing (after `deliverPush` has resolved: see there). */
export function shownNotifications(page: Page): Promise<{ title: string; body: string; tag: string; data: { task?: string; occ?: string } }[]> {
  return page.evaluate(async () => {
    const reg = await navigator.serviceWorker.getRegistration("/app/");
    return ((await reg?.getNotifications()) ?? []).map((n) => ({ title: n.title, body: n.body, tag: n.tag, data: n.data as { task?: string; occ?: string } }));
  });
}
