import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "../ui/tokens.css";
import { ScheduleKind, TaskStatus, TimeFormat, type Task, type UserSettings } from "../core/pb/todopia/sync/v1/entities_pb";
import { atWallTime, deviceZone, parseIsoDate, timestampOf, type Instant } from "../core/time";
import { commandDefs, createCommands, createRegistry } from "../commands";
import { scheduleOf, type Schedule } from "../model/schedule";
import { fakeContext, fakeEngine } from "../../../test/commands-fixtures";
import { repeating, settings, task } from "../../../test/sync-fixtures";
import SchedulePanel from "./SchedulePanel.svelte";

// The date panel of the task editor (spec M3a §6.5): every control runs one `task.setSchedule` of
// the panel's session, and merely opening, focusing or closing it writes nothing. This file also
// runs in WebKit (`browser-webkit`): the panel ships to Safari, where a press outside closes it
// before a blur fires.

const ZONE = deviceZone();
const at = (day: string, minute: number): Instant => atWallTime(parseIsoDate(day), minute, ZONE);
// Monday 16 Nov 2026, 14:20 on the device's wall clock.
const NOW = at("2026-11-16", 14 * 60 + 20);
const h = (hh: number, mm = 0) => hh * 60 + mm;

const none: Schedule = { kind: "none" };
const allDay = (start: string, end = start): Schedule => ({ kind: "allDay", start, end });
const timed = (day: string, from: number, to: number, endDay = day, tz = ZONE): Schedule => ({
  kind: "timed",
  startAt: at(day, from),
  endAt: at(endDay, to),
  tz,
});

/** A stored task with the schedule's fields (as `setSchedule` writes them). */
function scheduled(s: Schedule, over: Partial<Task> = {}): Task {
  return task("t1", {
    status: TaskStatus.TODO,
    scheduleKind: s.kind === "allDay" ? ScheduleKind.ALL_DAY : s.kind === "timed" ? ScheduleKind.TIMED : ScheduleKind.NONE,
    startDate: s.kind === "allDay" ? s.start : "",
    endDate: s.kind === "allDay" ? s.end : "",
    startAt: s.kind === "timed" ? timestampOf(s.startAt) : undefined,
    endAt: s.kind === "timed" ? timestampOf(s.endAt) : undefined,
    tz: s.kind === "timed" ? s.tz : "",
    ...over,
  });
}

const PREFS = settings("s1", "u1", { weekStart: 1, timeFormat: TimeFormat.H24, defaultDurationMin: 60 });

async function setup(o: { task?: Task; settings?: UserSettings; others?: Task[]; gridHidden?: boolean } = {}) {
  const engine = fakeEngine({ reactive: true, tasks: [o.task ?? scheduled(none), ...(o.others ?? [])], settings: [o.settings ?? PREFS] });
  const ctx = fakeContext(engine);
  const commands = createCommands(ctx, createRegistry(commandDefs));
  const run = vi.spyOn(commands, "run");
  const anchor = document.createElement("button");
  anchor.textContent = "Schedule";
  anchor.setAttribute("style", "position:fixed;left:20px;top:20px;width:160px;height:28px");
  const outside = document.createElement("button");
  outside.textContent = "Elsewhere";
  outside.setAttribute("style", "position:fixed;left:520px;top:520px;width:120px;height:28px");
  document.body.append(anchor, outside);
  const onclose = vi.fn();
  const screen = await render(SchedulePanel, { props: { engine, commands, notifications: ctx.notifications, taskId: "t1", userId: "u1", anchor, onclose } });
  if (!o.gridHidden) await expect.element(screen.getByRole("grid")).toBeVisible();
  return { engine, ctx, commands, run, onclose, screen, anchor, outside };
}

type Setup = Awaited<ReturnType<typeof setup>>;

const stored = (s: Setup) => scheduleOf(s.engine.tasks.get("t1")!);
const sets = (s: Setup) => s.run.mock.calls.filter((c) => c[0] === "task.setSchedule");
const cell = (iso: string) => document.querySelector<HTMLElement>(`[role="gridcell"][data-date="${iso}"]`)!;
const shiftClick = (iso: string) => page.elementLocator(cell(iso)).click({ modifiers: ["Shift"] });
const selectedDays = () =>
  [...document.querySelectorAll<HTMLElement>('[role="gridcell"][aria-selected="true"]')].map((c) => c.dataset.date);
const field = (s: Setup, name: "Starts" | "Ends") => s.screen.getByRole("combobox", { name });

beforeEach(async () => {
  await page.viewport(900, 800);
  // The clock keeps running from there (`shouldAdvanceTime`), so a failing `expect.element` times out instead of waiting on a frozen `Date`.
  vi.useFakeTimers({ toFake: ["Date", "Temporal"], now: NOW.epochMilliseconds, shouldAdvanceTime: true });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.querySelectorAll("body > button").forEach((el) => el.remove());
});

describe("SchedulePanel reads without writing", () => {
  it("runs nothing on open, on moving focus through the fields and on close, also for a task set in another zone", async () => {
    const ny = timed("2026-11-16", h(10), h(11), "2026-11-16", "America/New_York");
    const s = await setup({ task: scheduled(ny) });
    await userEvent.click(field(s, "Starts"));
    await userEvent.keyboard("{Tab}");
    await userEvent.click(field(s, "Ends"));
    await userEvent.keyboard("{Tab}{Tab}");
    await s.screen.unmount();
    expect(s.run).not.toHaveBeenCalled();
    expect(s.engine.calls).toEqual([]);
    expect(stored(s)).toEqual(ny);
  });

  it("puts focus on the selected day and shows the stored schedule", async () => {
    const s = await setup({ task: scheduled(allDay("2026-11-17", "2026-11-19")) });
    await vi.waitFor(() => expect(document.activeElement).toBe(cell("2026-11-17")));
    expect(selectedDays()).toEqual(["2026-11-17", "2026-11-18", "2026-11-19"]);
    await expect.element(s.screen.getByRole("switch", { name: "All day" })).toBeChecked();
    expect(s.screen.getByRole("combobox").elements()).toHaveLength(0);
  });

  it("starts on today's month and focus when there is no date", async () => {
    const s = await setup();
    await expect.element(s.screen.getByRole("grid", { name: "November 2026" })).toBeVisible();
    await vi.waitFor(() => expect(document.activeElement).toBe(cell("2026-11-16")));
    expect(selectedDays()).toEqual([]);
  });
});

describe("SchedulePanel re-render", () => {
  it("a change of the stored task while it is open runs nothing, and the panel follows it", async () => {
    const s = await setup({ task: scheduled(timed("2026-11-16", h(10), h(11))) });
    s.engine.tasks.set("t1", scheduled(timed("2026-11-17", h(14), h(15))));
    await expect.element(field(s, "Starts")).toHaveValue("14:00");
    expect(selectedDays()).toEqual(["2026-11-17"]);
    await userEvent.click(field(s, "Ends"));
    await userEvent.keyboard("{Tab}");
    expect(s.run).not.toHaveBeenCalled();
    expect(s.engine.calls).toEqual([]);
  });
});

describe("SchedulePanel controls", () => {
  it("each quick button runs one coalesced command and one undo takes the whole session back", async () => {
    const s = await setup();
    await s.screen.getByRole("button", { name: "Today" }).click();
    expect(stored(s)).toEqual(allDay("2026-11-16"));
    await s.screen.getByRole("button", { name: "Tomorrow" }).click();
    expect(stored(s)).toEqual(allDay("2026-11-17"));
    await s.screen.getByRole("button", { name: "Next week" }).click();
    expect(stored(s)).toEqual(allDay("2026-11-23"));
    await s.screen.getByRole("button", { name: "Clear" }).click();
    expect(stored(s)).toEqual(none);

    expect(sets(s)).toHaveLength(4);
    expect(s.engine.calls).toHaveLength(4);
    const sessions = new Set(sets(s).map((c) => (c[1] as { session: string }).session));
    expect(sessions.size).toBe(1);
    expect([...sessions][0]).toMatch(/^[0-9a-f-]{36}$/);

    // One step: a single undo restores the state before the panel.
    s.commands.undo();
    expect(stored(s)).toEqual(none);
    expect(s.commands.canUndo).toBe(false);
  });

  it("Next week is the next week start after today (Sunday start: 22 Nov)", async () => {
    const s = await setup({ settings: settings("s1", "u1", { weekStart: 7, timeFormat: TimeFormat.H24 }) });
    await s.screen.getByRole("button", { name: "Next week" }).click();
    expect(stored(s)).toEqual(allDay("2026-11-22"));
  });

  it("a click picks a day, a Shift-click extends from it, one command each", async () => {
    const s = await setup();
    await userEvent.click(cell("2026-11-17"));
    expect(stored(s)).toEqual(allDay("2026-11-17"));
    await shiftClick("2026-11-20");
    expect(stored(s)).toEqual(allDay("2026-11-17", "2026-11-20"));
    // The anchor stays the plain pick: a Shift-click before it extends backwards from it.
    await shiftClick("2026-11-13");
    expect(stored(s)).toEqual(allDay("2026-11-13", "2026-11-17"));
    expect(sets(s)).toHaveLength(3);
    expect(s.engine.calls).toHaveLength(3);
  });

  it("a Shift-click with no pick of this panel extends from the stored first day", async () => {
    const s = await setup({ task: scheduled(allDay("2026-11-18")) });
    await shiftClick("2026-11-24");
    expect(stored(s)).toEqual(allDay("2026-11-18", "2026-11-24"));
  });

  it("All day off then on is a round trip", async () => {
    const original = allDay("2026-11-17");
    const s = await setup({ task: scheduled(original) });
    const toggle = s.screen.getByRole("switch", { name: "All day" });
    await toggle.click();
    const timedNow = stored(s);
    expect(timedNow.kind).toBe("timed");
    if (timedNow.kind !== "timed") return;
    // The first day at 09:00 (it is not today), for the default duration, in the device zone.
    expect(timedNow).toEqual(timed("2026-11-17", h(9), h(10)));
    await expect.element(toggle).not.toBeChecked();
    await expect.element(field(s, "Starts")).toHaveValue("09:00");
    await expect.element(field(s, "Ends")).toHaveValue("10:00");

    await toggle.click();
    expect(stored(s)).toEqual(original);
    await expect.element(toggle).toBeChecked();
    expect(s.screen.getByRole("combobox").elements()).toHaveLength(0);
    expect(sets(s)).toHaveLength(2);
  });

  it("typing a start keeps the duration, typing an end changes it, and the duration shows next to the end", async () => {
    const s = await setup({ task: scheduled(timed("2026-11-16", h(10), h(11))) });
    await expect.element(s.screen.getByText("1 h", { exact: true })).toBeVisible();

    await field(s, "Starts").fill("9:30");
    await userEvent.keyboard("{Enter}");
    expect(stored(s)).toEqual(timed("2026-11-16", h(9, 30), h(10, 30)));

    await field(s, "Ends").fill("11");
    await userEvent.keyboard("{Enter}");
    expect(stored(s)).toEqual(timed("2026-11-16", h(9, 30), h(11)));
    await expect.element(s.screen.getByText("1 h 30 min", { exact: true })).toBeVisible();

    expect(sets(s)).toHaveLength(2);
    expect(s.engine.calls).toHaveLength(2);
    s.commands.undo();
    expect(stored(s)).toEqual(timed("2026-11-16", h(10), h(11)));
  });

  it("the end list names each end by its duration and picking one sets it", async () => {
    const s = await setup({ task: scheduled(timed("2026-11-16", h(10), h(11))) });
    await userEvent.click(field(s, "Ends"));
    await expect.element(s.screen.getByRole("option", { name: /^10:15 \(15 min\)/ })).toBeVisible();
    // Nothing at or before the start is offered.
    expect(s.screen.getByRole("option", { name: /^10:00 / }).elements()).toHaveLength(0);
    await s.screen.getByRole("option", { name: /^12:00 \(2 h\)/ }).click();
    expect(stored(s)).toEqual(timed("2026-11-16", h(10), h(12)));
  });

  it("an end that is not after the start is refused with a message and runs nothing", async () => {
    const s = await setup({ task: scheduled(timed("2026-11-16", h(10), h(11))) });
    await field(s, "Ends").fill("09:00");
    await userEvent.keyboard("{Enter}");
    expect(sets(s)).toHaveLength(0);
    expect(stored(s)).toEqual(timed("2026-11-16", h(10), h(11)));
    await expect.element(s.screen.getByRole("alert")).toHaveTextContent("The end must be after the start");
    await expect.element(field(s, "Ends")).toHaveValue("11:00");
  });

  it("follows a 12-hour clock from the preferences", async () => {
    const s = await setup({
      task: scheduled(timed("2026-11-16", h(14), h(15, 30))),
      settings: settings("s1", "u1", { weekStart: 1, timeFormat: TimeFormat.H12 }),
    });
    await expect.element(field(s, "Starts")).toHaveValue("2:00 PM");
    await expect.element(field(s, "Ends")).toHaveValue("3:30 PM");
    await field(s, "Starts").fill("9:15am");
    await userEvent.keyboard("{Enter}");
    expect(stored(s)).toEqual(timed("2026-11-16", h(9, 15), h(10, 45)));
  });

  it("starts the week on the preferred day", async () => {
    const s = await setup({ settings: settings("s1", "u1", { weekStart: 7, timeFormat: TimeFormat.H24 }) });
    expect(s.screen.getByRole("columnheader").elements()[0]!.getAttribute("aria-label")).toBe("Sun");
  });
});

describe("SchedulePanel limits", () => {
  it("refuses a 15-day timed range: the range does not extend", async () => {
    const s = await setup({ task: scheduled(timed("2026-11-16", h(10), h(11))) });
    await userEvent.click(cell("2026-11-16"));
    const before = sets(s).length;
    // 16 Nov 10:00 to 1 Dec 11:00 is 15 days and an hour: more than the planner takes.
    await shiftClick("2026-12-01");
    expect(sets(s)).toHaveLength(before);
    expect(stored(s)).toEqual(timed("2026-11-16", h(10), h(11)));
    expect(selectedDays()).toEqual(["2026-11-16"]);

    // 13 days later is fine, and the anchor is still the 16th.
    await shiftClick("2026-11-29");
    expect(stored(s)).toEqual(timed("2026-11-16", h(10), h(11), "2026-11-29"));
    expect(selectedDays()).toHaveLength(14);
  });

  it("takes an all-day range as long as the planner does", async () => {
    const s = await setup({ task: scheduled(allDay("2026-11-16")) });
    await userEvent.click(cell("2026-11-16"));
    await shiftClick("2026-12-01");
    expect(stored(s)).toEqual(allDay("2026-11-16", "2026-12-01"));
  });
});

describe("SchedulePanel closing", () => {
  it("Esc closes the panel and does not bubble past it", async () => {
    const s = await setup({ task: scheduled(allDay("2026-11-17")) });
    const bubbled = vi.fn();
    window.addEventListener("keydown", bubbled);
    try {
      await vi.waitFor(() => expect(document.activeElement).toBe(cell("2026-11-17")));
      await userEvent.keyboard("{Escape}");
      expect(s.onclose).toHaveBeenCalledOnce();
      expect(bubbled).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("keydown", bubbled);
    }
  });

  it("Esc in a time field with a draft reverts it first, the next Esc closes the panel", async () => {
    const s = await setup({ task: scheduled(timed("2026-11-16", h(10), h(11))) });
    await field(s, "Starts").fill("1230");
    await userEvent.keyboard("{Escape}");
    expect(s.onclose).not.toHaveBeenCalled();
    await expect.element(field(s, "Starts")).toHaveValue("10:00");
    await userEvent.keyboard("{Escape}");
    expect(s.onclose).toHaveBeenCalledOnce();
    expect(sets(s)).toHaveLength(0);
  });

  it("a press outside asks to close", async () => {
    const s = await setup();
    await userEvent.click(s.outside);
    expect(s.onclose).toHaveBeenCalledOnce();
  });

  it("a time typed and not committed is applied when a press outside closes the panel (no blur fires)", async () => {
    const s = await setup({ task: scheduled(timed("2026-11-16", h(10), h(11))) });
    // The owner closes the panel on the press, as the task editor does: the panel is gone before a blur.
    s.onclose.mockImplementation(() => void s.screen.unmount());
    await field(s, "Starts").fill("1015");
    expect(sets(s)).toHaveLength(0);
    await userEvent.click(s.outside);
    expect(s.onclose).toHaveBeenCalledOnce();
    expect(sets(s)).toHaveLength(1);
    expect(stored(s)).toEqual(timed("2026-11-16", h(10, 15), h(11, 15)));
  });

  it("a draft that is not a time, or an end before the start, is dropped when the panel closes", async () => {
    const s = await setup({ task: scheduled(timed("2026-11-16", h(10), h(11))) });
    s.onclose.mockImplementation(() => void s.screen.unmount());
    await field(s, "Ends").fill("0900");
    await userEvent.click(s.outside);
    expect(sets(s)).toHaveLength(0);
    expect(stored(s)).toEqual(timed("2026-11-16", h(10), h(11)));

    const t = await setup({ task: scheduled(timed("2026-11-16", h(10), h(11))) });
    t.onclose.mockImplementation(() => void t.screen.unmount());
    await field(t, "Starts").fill("abc");
    await userEvent.click(t.outside);
    expect(sets(t)).toHaveLength(0);
  });
});

describe("SchedulePanel and a backlog subtask of a backlog parent (C4)", () => {
  const parent = (status: TaskStatus) => task("p", { status, scheduleKind: ScheduleKind.NONE });
  const child = () => scheduled(none, { status: TaskStatus.BACKLOG, parentTaskId: "p" });

  it("disables the date picks and says why: the parent moves out first", async () => {
    const t = await setup({ task: child(), others: [parent(TaskStatus.BACKLOG)], gridHidden: true });
    await expect.element(t.screen.getByText("Move the parent task out of the backlog first")).toBeVisible();
    for (const name of ["Today", "Tomorrow", "Next week"]) await expect.element(t.screen.getByRole("button", { name })).toBeDisabled();
    await expect.element(t.screen.getByRole("switch", { name: "All day" })).toBeDisabled();
    // A rule would date it too (ADR 0068): no repeat section.
    expect(t.screen.getByRole("button", { name: /^Repeat:/ }).query()).toBeNull();
    const grid = document.querySelector<HTMLElement>('[role="grid"]')!;
    expect(grid.closest("[inert]")).not.toBeNull();
    // Focus stays in the panel (not on an unreachable day).
    expect(document.activeElement?.closest('[role="dialog"], .panel')).not.toBeNull();
    await userEvent.keyboard("{Enter}");
    expect(sets(t)).toHaveLength(0);
    expect(t.engine.calls).toHaveLength(0);
  });

  it("a backlog subtask of a to-do parent may take a date: no hint, the picks work", async () => {
    const t = await setup({ task: child(), others: [parent(TaskStatus.TODO)] });
    expect(document.body.textContent).not.toContain("Move the parent task out of the backlog first");
    await t.screen.getByRole("button", { name: "Today" }).click();
    expect(stored(t)).toEqual(allDay("2026-11-16"));
    expect(t.engine.tasks.get("t1")!.status).toBe(TaskStatus.TODO);
  });
});

describe("SchedulePanel repeat (M5b)", () => {
  const menuPick = async (s: Setup, name: string) => {
    await s.screen.getByRole("button", { name: /^Repeat:/ }).click();
    await s.screen.getByRole("menuitemradio", { name }).click();
  };

  it("hosts the repeat section: a preset runs task.setRepeat under the panel's session and the preview follows", async () => {
    const s = await setup({ task: scheduled(allDay("2026-11-16")) });
    await menuPick(s, "Weekly on Monday");
    expect(s.engine.tasks.get("t1")!.rrule).toBe("FREQ=WEEKLY;BYDAY=MO");
    const repeats = s.run.mock.calls.filter((c) => c[0] === "task.setRepeat");
    expect(repeats).toHaveLength(1);
    expect(repeats[0]![1]).toMatchObject({ id: "t1", rrule: "FREQ=WEEKLY;BYDAY=MO", mode: "due" });
    expect((repeats[0]![1] as { session: string }).session).toMatch(/^[0-9a-f-]{36}$/);
    await expect.element(s.screen.getByText("Next: Mon 23 Nov · Mon 30 Nov · Mon 7 Dec")).toBeVisible();
  });

  it("two section controls that keep the start are one undo step: one undo restores the rule the panel opened with", async () => {
    const s = await setup({ task: repeating("t1", "FREQ=DAILY", "2026-11-16") });
    await s.screen.getByRole("radio", { name: "After" }).click();
    await s.screen.getByRole("spinbutton", { name: "Occurrences" }).fill("4");
    expect(s.engine.tasks.get("t1")!.rrule).toBe("FREQ=DAILY;COUNT=4");
    expect(sets(s)).toHaveLength(0);
    s.commands.undo();
    expect(s.engine.tasks.get("t1")!.rrule).toBe("FREQ=DAILY");
    expect(s.commands.canUndo).toBe(false);
  });

  it("a control that snaps the start also writes the schedule, which makes it its own undo step (ruling C8)", async () => {
    const s = await setup({ task: scheduled(allDay("2026-11-16")) });
    await menuPick(s, "Custom…");
    await s.screen.getByRole("button", { name: "Thursday" }).click();
    expect(s.engine.tasks.get("t1")!.rrule).toBe("FREQ=WEEKLY;BYDAY=MO,TH");
    // Monday off: the first date is Thursday 19 Nov, so the start moves with the rule.
    await s.screen.getByRole("button", { name: "Monday" }).click();
    expect(s.engine.tasks.get("t1")!.rrule).toBe("FREQ=WEEKLY;BYDAY=TH");
    expect(stored(s)).toEqual(allDay("2026-11-19"));
    s.commands.undo();
    expect(s.engine.tasks.get("t1")!.rrule).toBe("FREQ=WEEKLY;BYDAY=MO,TH");
    expect(stored(s)).toEqual(allDay("2026-11-16"));
    s.commands.undo();
    expect(s.engine.tasks.get("t1")!.rrule).toBe("");
    expect(s.commands.canUndo).toBe(false);
  });

  it("a subtask's panel shows Repeat: a preset sets the subtask's rule (ADR 0068)", async () => {
    const s = await setup({ task: scheduled(allDay("2026-11-16"), { parentTaskId: "p" }), others: [task("p", { status: TaskStatus.TODO })] });
    await menuPick(s, "Daily");
    expect(s.engine.tasks.get("t1")).toMatchObject({ parentTaskId: "p", rrule: "FREQ=DAILY" });
    await expect.element(s.screen.getByText("Next: Tue 17 Nov · Wed 18 Nov · Thu 19 Nov")).toBeVisible();
  });

  // Owner 2026-12-21: in Clear's tooltip, not a line of its own.
  it("says that clearing the date stops the repeat, in Clear's tooltip, only for a repeating task", async () => {
    const plain = await setup({ task: scheduled(allDay("2026-11-16")) });
    await expect.element(plain.screen.getByRole("button", { name: "Clear" })).not.toHaveAttribute("title");
    await plain.screen.unmount();
    const rep = await setup({ task: repeating("t1", "FREQ=DAILY", "2026-11-16") });
    await expect.element(rep.screen.getByRole("button", { name: "Clear" })).toHaveAttribute("title", "Removing the date stops the repeat.");
    expect(document.body.textContent).not.toContain("Removing the date stops the repeat.");
  });
});

describe("SchedulePanel reminders (M5c)", () => {
  it("hosts the reminders section under the repeat section, only for a scheduled task", async () => {
    const s = await setup({ task: scheduled(allDay("2026-11-16")) });
    const repeat = s.screen.getByRole("button", { name: /^Repeat:/ });
    const add = s.screen.getByRole("button", { name: "+ Add reminder" });
    await expect.element(add).toBeVisible();
    expect(repeat.element().compareDocumentPosition(add.element()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await s.screen.getByRole("button", { name: "+ Add reminder" }).click();
    await s.screen.getByRole("menuitem", { name: "On the day · 09:00" }).click();
    const sent = s.run.mock.calls.filter((c) => c[0] === "task.setReminders");
    expect(sent).toHaveLength(1);
    expect(sent[0]![1]).toMatchObject({ id: "t1", reminders: [{ kind: "allDay", daysBefore: 0, minute: 540 }] });
    expect((sent[0]![1] as { session: string }).session).toMatch(/^[0-9a-f-]{36}$/);
    await s.screen.unmount();
    const undated = await setup({ task: scheduled(none) });
    expect(undated.screen.getByRole("button", { name: "+ Add reminder" }).query()).toBeNull();
  });

  it("two reminders added in one panel session are one undo step", async () => {
    const s = await setup({ task: scheduled(allDay("2026-11-16")) });
    for (const name of ["On the day · 09:00", "The day before · 09:00"]) {
      await s.screen.getByRole("button", { name: "+ Add reminder" }).click();
      await s.screen.getByRole("menuitem", { name }).click();
    }
    expect(s.engine.tasks.get("t1")!.reminders).toHaveLength(2);
    s.commands.undo();
    expect(s.engine.tasks.get("t1")!.reminders).toHaveLength(0);
  });
});
