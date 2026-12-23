import { createHash } from "node:crypto";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { targetUrl } from "../src/sw/click";
import { BELL } from "../src/lib/widgets/task-editor-icons";
import { addDays, calendar, capturedPushes, card, compactEditor, createAllDayTask, createSeries, createTasksIn, dayColumn, deliverPush, frame, leftDate, openDatePanel, openEditor, remindersDue, ribbon, scheduleChip, schedulePanel, seedList, setSchedule, shownNotifications, showLists, signedInPage, startDrag, taskRow, todayIso, undo, fullEditor, openSettings } from "./session";

// Reminders and Web Push through the real app and server (M5c spec §11.1, A38), Chromium only (CDP). A real push
// service is the owner's manual check: here `subscribe` is stubbed (`stubPush`), the server's transport appends
// every push to a capture file, `worker dev-reminders-due` makes a task's rows due, and `ServiceWorker.deliverPushMessage`
// hands a push to the real `/app/sw.js`. Tasks start TOMORROW at 10:00 in a pinned zone (Europe/Berlin): a reminder
// whose time has passed never fires (A6), and the notification says "Tomorrow" before a time that is not today's (R17).

// The new headless Chromium (`chromium` channel): the headless shell Playwright runs by default answers "denied"
// to `Notification.permission` inside a service worker whatever the context grants, so `showNotification` fails there.
test.use({ channel: "chromium" });

const ZONE = "Europe/Berlin";
const PUSH = { permission: "granted" } as const;
const putSubscription = (page: Page) => page.waitForResponse((r) => r.request().method() === "PUT" && new URL(r.url()).pathname === "/api/push/subscription");
const deleteSubscription = (page: Page) => page.waitForResponse((r) => r.request().method() === "DELETE" && new URL(r.url()).pathname === "/api/push/subscription");

/** The endpoint of the stub's current subscription (`stubPush` keeps it in `localStorage`). */
const stubEndpoint = (page: Page) =>
  page.evaluate(() => (JSON.parse(localStorage.getItem("__tp_stub_push") ?? "null") as { endpoint: string } | null)?.endpoint);

/** A signed-in page in the pinned zone with push stubbed. */
const signedIn = (browser: Parameters<typeof signedInPage>[0], permission: "granted" | "denied" = "granted") =>
  signedInPage(browser, { context: { timezoneId: ZONE }, push: { permission } });

/** How many of the icons in `scope` are the bell (told from the others by their markup, `widgets/task-editor-icons`). */
const bellCount = (scope: Locator) => scope.locator("svg").evaluateAll((svgs, bell) => svgs.filter((s) => s.innerHTML === bell).length, BELL);

/** The reminders editor of the open date panel. */
const remindersOf = (panel: Locator) => panel.getByRole("group", { name: "Reminders" });

/** Picks the preset `label` from the "+ Add reminder" menu of `scope`. */
async function addReminder(page: Page, scope: Locator, label: RegExp): Promise<void> {
  await scope.getByRole("button", { name: "+ Add reminder" }).click();
  await page.getByRole("menuitem", { name: label }).click();
}

/** Opens the date panel of the open editor, checks its reminders read `texts`, and closes it. */
async function expectReminders(page: Page, texts: string[]): Promise<void> {
  const panel = await openDatePanel(page);
  await expect(remindersOf(panel).getByRole("listitem")).toHaveText(texts);
  await page.keyboard.press("Escape");
  await expect(schedulePanel(page)).toHaveCount(0);
}

/** Tomorrow's ISO date on the page's clock. */
const tomorrow = async (page: Page) => addDays(await todayIso(page), 1);

/** The task's id (its sidebar row's `data-task-id`). */
async function taskId(page: Page, title: string): Promise<string> {
  return (await taskRow(page, title).getAttribute("data-task-id"))!;
}

/** The instant of the ISO `date` at `hour`:00 on the page's wall clock. */
const instantAt = (page: Page, date: string, hour: number) =>
  page.evaluate(([date, hour]) => {
    const [y, m, d] = (date as string).split("-").map(Number) as [number, number, number];
    return new Date(y, m - 1, d, hour as number).getTime();
  }, [date, hour] as const);

/**
 * A task named "Stand-up" in the list "Work", tomorrow 10:00–10:30, in the compact editor with the date panel open.
 * Its `id` is read from its sidebar row before it has a date: the sidebar hides scheduled tasks by default.
 */
async function scheduledStandUp(page: Page, workspaceId: string, phone = false): Promise<{ id: string; editor: Locator; panel: Locator }> {
  await seedList(page, workspaceId, "Work", 0);
  if (phone) await showLists(page);
  await createTasksIn(page, "Work", ["Stand-up"]);
  const id = await taskId(page, "Stand-up");
  let editor: Locator;
  if (phone) {
    // On a phone a tap opens the editor full screen.
    await taskRow(page, "Stand-up").getByRole("button", { name: "Stand-up", exact: true }).first().click();
    editor = fullEditor(page);
    await expect(editor.getByRole("textbox", { name: "Task title" })).toHaveValue("Stand-up");
  } else editor = await openEditor(page, "Stand-up");
  await setSchedule(page, editor, { preset: "Tomorrow" });
  await setSchedule(page, editor, { allDay: false, start: "10:00", end: "10:30" });
  return { id, editor, panel: await openDatePanel(page) };
}

const synced = (page: Page) => expect(page.locator('[data-sync="synced"]')).toBeAttached();

test("a first reminder in the date panel registers this browser, shows the chip and the bell; ⌘Z removes it", async ({ browser }) => {
  const { page, workspaceId } = await signedIn(browser, PUSH.permission);
  const { editor, panel } = await scheduledStandUp(page, workspaceId);
  await expect(remindersOf(panel).getByRole("listitem")).toHaveCount(0);
  // No reminder, no note about notifications (owner 2026-12-21); the first reminder registers this browser.
  await expect(panel.getByText(/Notifications aren't on in this browser/)).toHaveCount(0);

  const put = putSubscription(page);
  await addReminder(page, panel, /^15 min before$/);
  expect((await put).status()).toBe(204); // the server answered the stubbed endpoint
  expect(await stubEndpoint(page)).toMatch(/^https:\/\/fcm\.googleapis\.com\//);
  await expect(remindersOf(panel).getByRole("listitem")).toHaveText("15 min before");
  await expect(panel.getByText(/Notifications aren't on in this browser/)).toHaveCount(0);

  // The editor's chip: the count in its name and the bell (the icon's own paths).
  await page.keyboard.press("Escape");
  await expect(schedulePanel(page)).toHaveCount(0);
  await expect(scheduleChip(editor)).toHaveAccessibleName(/, 1 reminder$/);
  await expect.poll(() => bellCount(scheduleChip(editor))).toBe(1);

  // One ⌘Z: the reminder goes, the schedule stays.
  await undo(page);
  await expect(scheduleChip(editor)).not.toHaveAccessibleName(/reminder/);
  await expect.poll(() => bellCount(scheduleChip(editor))).toBe(0);
  await expect(scheduleChip(editor)).toHaveAccessibleName(/10:00/);
  await page.context().close();
});

test("a default 15 min before in settings goes on a task drawn on the calendar and on an undated task dropped on the grid", async ({ browser }) => {
  const { page } = await signedIn(browser, PUSH.permission);
  await createTasksIn(page, "Inbox", ["Alpha"]);
  const left = (await leftDate(page))!;

  await openSettings(page, "Reminders");
  const timed = page.getByRole("group", { name: "Timed tasks" });
  const put = putSubscription(page);
  await addReminder(page, timed, /^15 min before$/);
  expect((await put).status()).toBe(204); // the first default asks for the permission and registers
  await expect(timed.getByRole("listitem")).toHaveText("15 min before");
  await expect(page.getByRole("group", { name: "All-day tasks" }).getByRole("listitem")).toHaveCount(0);
  await page.getByRole("button", { name: "Close" }).click();
  await expect(calendar(page)).toBeVisible();

  const box = async (l: Locator) => (await l.boundingBox())!;
  await ribbon(page).evaluate((el) => (el.scrollTop = 480));
  await frame(page);

  // Draw 10:00–11:00 on the second day and name it.
  const column = await box(dayColumn(page, addDays(left, 1)));
  await page.mouse.move(column.x + column.width / 2, column.y + 601);
  await page.mouse.down();
  await page.mouse.move(column.x + column.width / 2, column.y + 607, { steps: 2 });
  await page.mouse.move(column.x + column.width / 2, column.y + 661, { steps: 8 });
  await frame(page);
  await page.mouse.up();
  const draft = ribbon(page).locator(".draft input");
  await expect(draft).toBeFocused();
  await page.keyboard.type("Drawn");
  await page.keyboard.press("Enter");
  await expect(card(page, "Drawn")).toHaveCount(1);
  await card(page, "Drawn").getByRole("button", { name: /^Drawn,/ }).click();
  await expect(scheduleChip(compactEditor(page))).toHaveAccessibleName(/, 1 reminder$/);
  await expectReminders(page, ["15 min before"]);
  await page.keyboard.press("Escape");
  await expect(compactEditor(page)).toHaveCount(0);

  // Drag the undated Alpha onto the grid of the third day.
  const target = await box(dayColumn(page, addDays(left, 2)));
  const drag = await startDrag(page, taskRow(page, "Alpha"));
  await drag.at(target.x + target.width / 2, target.y + 610);
  await drag.drop();
  await expect(card(page, "Alpha")).toHaveCount(1);
  await card(page, "Alpha").getByRole("button", { name: /^Alpha,/ }).click();
  await expect(scheduleChip(compactEditor(page))).toHaveAccessibleName(/, 1 reminder$/);
  await expectReminders(page, ["15 min before"]);
  await page.context().close();
});

test("a due reminder reaches the browser as a notification: the payload, the push, \"Stand-up · Tomorrow 10:00\" over \"Work\"", async ({ browser }) => {
  const { page, workspaceId } = await signedIn(browser, PUSH.permission);
  const { id, panel } = await scheduledStandUp(page, workspaceId);
  const put = putSubscription(page);
  await addReminder(page, panel, /^15 min before$/);
  await put;
  await synced(page);
  const day = await tomorrow(page);

  await remindersDue(id);
  await expect.poll(() => capturedPushes().filter((p) => p.payload.task === id), { timeout: 5_000 }).toHaveLength(1);
  const push = capturedPushes().find((p) => p.payload.task === id)!;
  expect(push.endpoint).toBe(await stubEndpoint(page));
  expect(push.urgency).toBe("high");
  expect(push.ttl).toBeGreaterThan(3_500); // until an hour after the fire, which was 15 min before the start: made due just now
  expect(push.ttl).toBeLessThanOrEqual(3_600);
  expect(push.topic).toBe(createHash("sha256").update(`${id}b15`).digest("base64url").slice(0, 32));
  expect(push.payload).toMatchObject({ v: 1, task: id, occ: "", title: "Stand-up", list: "Work", kind: "timed" });
  expect(Date.parse(push.payload.start as string)).toBe(await instantAt(page, day, 10));

  // The payload through the real service worker (the app also has no window open to the notification).
  await deliverPush(page, push.payload);
  await expect.poll(() => shownNotifications(page)).toEqual([{ title: expect.stringMatching(/^Stand-up · Tomorrow 10:00( AM)?$/), body: "Work", tag: `task:${id}:`, data: { task: id } }]);
  await page.context().close();
});

test("a weekly series' later occurrence is announced with its date, and /app/?task=&occ= opens the full editor on it", async ({ browser }) => {
  const { page, workspaceId } = await signedIn(browser, PUSH.permission);
  const { listId } = await seedList(page, workspaceId, "Work", 0);
  const day = await tomorrow(page);
  // Started six days ago: its next occurrence is tomorrow's (its current card is the old one, overdue).
  const id = await createSeries(page, workspaceId, "Stand-up", { from: addDays(day, -7), rrule: "FREQ=WEEKLY", timed: { minute: 10 * 60, dur: 30 }, listId, reminders: [15] });

  // This browser turns notifications on from the settings.
  await openSettings(page, "Reminders");
  const put = putSubscription(page);
  await page.getByRole("switch", { name: /Notifications in this browser/ }).check();
  expect((await put).status()).toBe(204);
  await expect(page.getByRole("switch", { name: /Notifications in this browser/ })).toBeChecked();

  await remindersDue(id);
  await expect.poll(() => capturedPushes().filter((p) => p.payload.task === id), { timeout: 5_000 }).toHaveLength(1);
  const push = capturedPushes().find((p) => p.payload.task === id)!;
  expect(push.payload).toMatchObject({ task: id, occ: day, title: "Stand-up", list: "Work", kind: "timed" });
  await deliverPush(page, push.payload);
  await expect.poll(() => shownNotifications(page)).toEqual([
    { title: expect.stringMatching(/^Stand-up · Tomorrow 10:00( AM)?$/), body: "Work", tag: `task:${id}:${day}`, data: { task: id, occ: day } },
  ]);
  const [shown] = await shownNotifications(page);

  // A click with this tab open: the worker posts `tp.openTask` to the window, which opens the occurrence.
  await page.evaluate(
    ([id, occurrence]) => navigator.serviceWorker.dispatchEvent(new MessageEvent("message", { data: { type: "tp.openTask", id, occurrence } })),
    [id, day] as const,
  );
  await expect(fullEditor(page).getByRole("textbox", { name: "Task title" })).toHaveValue("Stand-up");
  await expect(fullEditor(page).getByText(/^Occurrence on /)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(fullEditor(page)).toHaveCount(0);

  // A click with no app window open: the worker opens the URL it builds from the notification's data.
  await page.goto(targetUrl(shown!.data));
  const editor = fullEditor(page);
  await expect(editor.getByRole("textbox", { name: "Task title" })).toHaveValue("Stand-up");
  await expect(editor.getByText(/^Occurrence on /)).toBeVisible();
  await expect(page).not.toHaveURL(/task=/); // the app took the parameters off the address
  await page.context().close();
});

test("a denied permission shows the quiet note and registers nothing", async ({ browser }) => {
  const { page, workspaceId } = await signedIn(browser, "denied");
  const requests: string[] = [];
  page.on("request", (r) => {
    if (new URL(r.url()).pathname.startsWith("/api/push/")) requests.push(`${r.method()} ${new URL(r.url()).pathname}`);
  });
  const { panel } = await scheduledStandUp(page, workspaceId);
  await expect(panel.getByText("Notifications are off in this browser.")).toHaveCount(0); // no reminder yet: no note
  await addReminder(page, panel, /^15 min before$/);
  await expect(remindersOf(panel).getByRole("listitem")).toHaveText("15 min before"); // the reminder is kept
  await expect(panel.getByText("Notifications are off in this browser.")).toBeVisible();
  await synced(page);
  expect(requests.filter((r) => r.startsWith("PUT"))).toEqual([]);
  await page.context().close();
});

test("Turn off in settings deletes the subscription: the next due reminder goes only to the new one", async ({ browser }) => {
  const { page, workspaceId } = await signedIn(browser, PUSH.permission);
  const { listId } = await seedList(page, workspaceId, "Work", 0);
  const day = await tomorrow(page);
  const id = await createSeries(page, workspaceId, "Stand-up", { from: addDays(day, -7), rrule: "FREQ=WEEKLY", timed: { minute: 10 * 60, dur: 30 }, listId, reminders: [15] });
  await openSettings(page, "Reminders");
  const put = putSubscription(page);
  await page.getByRole("switch", { name: /Notifications in this browser/ }).check();
  await put;
  const endpoint = await stubEndpoint(page);

  await remindersDue(id); // the series' row stays after a send (it moves to the next occurrence): a second one can be made due
  await expect.poll(() => capturedPushes().filter((p) => p.payload.task === id), { timeout: 5_000 }).toHaveLength(1);

  const del = deleteSubscription(page);
  await page.getByRole("switch", { name: /Notifications in this browser/ }).uncheck();
  expect((await del).status()).toBe(204);
  await expect(page.getByRole("switch", { name: /Notifications in this browser/ })).not.toBeChecked();
  expect(await stubEndpoint(page)).toBeUndefined(); // unsubscribed in the browser too

  // The proof that the old subscription is gone: with a NEW subscription (Turn on again) the next due reminder is
  // sent to the new endpoint, and the loop, which sends to every subscription of the user in one pass, sends nothing
  // more to the old one.
  const put2 = putSubscription(page);
  await page.getByRole("switch", { name: /Notifications in this browser/ }).check();
  expect((await put2).status()).toBe(204);
  const renewed = await stubEndpoint(page);
  expect(renewed).toBeDefined();
  expect(renewed).not.toBe(endpoint);
  await remindersDue(id);
  await expect.poll(() => capturedPushes().filter((p) => p.payload.task === id && p.endpoint === renewed), { timeout: 5_000 }).toHaveLength(1);
  expect(capturedPushes().filter((p) => p.payload.task === id && p.endpoint === endpoint)).toHaveLength(1);
  await page.context().close();
});

test("an all-day reminder fires on the user's zone: Turn on writes it, the push says allDay and \"Stand-up · Tomorrow\"", async ({ browser }) => {
  const { page, workspaceId } = await signedIn(browser, PUSH.permission);
  const day = await tomorrow(page);
  // On the day itself at 09:00 (tomorrow, so it is in the future): d0m540.
  const id = await createAllDayTask(page, workspaceId, "Stand-up", day, day, [{ daysBefore: 0, minute: 540 }]);

  // No row without the user's zone (A5); Turn on writes the browser's, and `remindersDue` waits for the row.
  await openSettings(page, "Reminders");
  const put = putSubscription(page);
  await page.getByRole("switch", { name: /Notifications in this browser/ }).check();
  expect((await put).status()).toBe(204);
  await expect(page.getByText(ZONE, { exact: true })).toBeVisible();
  await remindersDue(id);
  await expect.poll(() => capturedPushes().filter((p) => p.payload.task === id), { timeout: 5_000 }).toHaveLength(1);
  const push = capturedPushes().find((p) => p.payload.task === id)!;
  expect(push.payload).toMatchObject({ v: 1, task: id, occ: "", title: "Stand-up", kind: "allDay", start: day });
  expect(push.topic).toBe(createHash("sha256").update(`${id}d0m540`).digest("base64url").slice(0, 32));
  await deliverPush(page, push.payload);
  await expect.poll(() => shownNotifications(page)).toEqual([{ title: "Stand-up · Tomorrow", body: "Inbox", tag: `task:${id}:`, data: { task: id } }]);
  await page.context().close();
});

test("on a phone the reminders of the date panel fit the panel", async ({ browser }) => {
  const { page, workspaceId } = await signedInPage(browser, {
    context: { timezoneId: ZONE, isMobile: true, hasTouch: true, viewport: { width: 375, height: 812 } },
    push: PUSH,
  });
  const { editor, panel } = await scheduledStandUp(page, workspaceId, true);
  for (const label of [/^At start$/, /^5 min before$/, /^10 min before$/, /^15 min before$/, /^30 min before$/]) await addReminder(page, panel, label);
  await expect(remindersOf(panel).getByRole("listitem")).toHaveCount(5);
  await expect(remindersOf(panel).getByRole("button", { name: "+ Add reminder" })).toBeDisabled();
  await expect(panel.getByText("At most 5 reminders")).toBeVisible();

  const viewport = page.viewportSize()!;
  const bounds = (await panel.boundingBox())!;
  expect(bounds.x).toBeGreaterThanOrEqual(0);
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(viewport.width);
  for (const chip of await remindersOf(panel).getByRole("listitem").all()) {
    const c = (await chip.boundingBox())!;
    expect(c.x).toBeGreaterThanOrEqual(bounds.x);
    expect(c.x + c.width).toBeLessThanOrEqual(bounds.x + bounds.width + 1);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)).toBe(false);
  await page.keyboard.press("Escape");
  await expect(scheduleChip(editor)).toHaveAccessibleName(/, 5 reminders$/);
  await page.context().close();
});
