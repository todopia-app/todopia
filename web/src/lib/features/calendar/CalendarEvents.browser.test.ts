import { describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import "../../ui/tokens.css";
import { create } from "@bufbuild/protobuf";
import { CalendarAccountState, ExternalCalendarSchema, ScheduleKind, TaskStatus } from "../../core/pb/todopia/sync/v1/entities_pb";
import { atWallTime, dateOfEpochDay, timestampOf } from "../../core/time";
import { indexedEngine, isoOf, mountCalendar, reactiveView, timed, ZONE } from "../../../../test/calendar-harness";
import { allDay, center, frames, ghostEl, home, mount, mounted, press, rect, useGestureHooks } from "../../../../test/gestures-harness";
import { calendarAccount, externalCalendar, externalEvent } from "../../../../test/sync-fixtures";
import * as bandChunk from "./band-chunk";

// External events on the grid (spec 2026-11-27 §5.3, ADR 0045): read-only cards and bars placed beside tasks,
// opening their popover on a click, never dragged, selected or counted.

// The draft and band loaders as the gesture tests mock them (`useGestureHooks` restores them after each test).
vi.mock("./draft-chunk", async (importOriginal) => {
  const real = await importOriginal<typeof import("./draft-chunk")>();
  return { ...real, loadDraft: vi.fn(real.loadDraft), loadedDraft: vi.fn(real.loadedDraft) };
});
vi.mock("./band-chunk", async (importOriginal) => {
  const real = await importOriginal<typeof import("./band-chunk")>();
  return { ...real, loadBand: vi.fn(real.loadBand), loadedBand: vi.fn(real.loadedBand) };
});

useGestureHooks();

const meeting = (id: string, day: number, minute: number, dur: number, over: Parameters<typeof externalEvent>[1] = {}) => {
  const d = dateOfEpochDay(day);
  return externalEvent(id, {
    title: `Meeting ${id}`,
    scheduleKind: ScheduleKind.TIMED,
    startAt: timestampOf(atWallTime(d, minute, ZONE)),
    endAt: timestampOf(atWallTime(d, minute + dur, ZONE)),
    tz: ZONE,
    ...over,
  });
};
const calendars = () => [externalCalendar("c1", { name: "Meetings", color: "blue" })];
const eventEl = (id: string) => document.querySelector<HTMLElement>(`[data-event-id="${id}"]`);

describe("external events on the calendar grid", () => {
  it("an event card renders beside a task at the same hour", async () => {
    const h = home();
    const m = await mount([timed("t1", h + 1, 600, 60)], {}, { calendars: calendars(), events: [meeting("e1", h + 1, 600, 60)] });
    const card = eventEl("e1")!;
    expect(card.closest(".day")!.getAttribute("data-date")).toBe(isoOf(h + 1));
    expect(card.querySelector("button")!.getAttribute("aria-label")).toMatch(/^Meeting e1, /);
    // Two columns: the task and the event side by side, neither under the other's start.
    const task = m.button("t1").closest<HTMLElement>(".card")!;
    expect(card.style.getPropertyValue("--columns")).toBe("2");
    expect(task.style.getPropertyValue("--columns")).toBe("2");
    expect(new Set([card.style.getPropertyValue("--column"), task.style.getPropertyValue("--column")])).toEqual(new Set(["0", "1"]));
    expect(card.querySelector("input[type=checkbox]")).toBeNull();
  });

  it("pressing and dragging an event moves nothing", async () => {
    const h = home();
    const m = await mount([], {}, { calendars: calendars(), events: [meeting("e1", h + 1, 600, 60)] });
    const run = vi.spyOn(m.commands, "run");
    const c = center(eventEl("e1")!);
    const p = press(c.x, c.y);
    await p.to(c.x + 10, c.y + 10);
    await p.to(c.x + m.colW, c.y + 60);
    expect(ghostEl()).toBeNull();
    p.up();
    await frames(2);
    expect(m.engine.calls).toEqual([]);
    expect(run.mock.calls.filter(([id]) => id !== "event.open")).toEqual([]);
  });

  it("a click opens the event", async () => {
    const h = home();
    const m = await mount([], {}, { calendars: calendars(), events: [meeting("e1", h + 1, 600, 60)] });
    eventEl("e1")!.querySelector("button")!.click();
    expect(m.ui.openEvent).toHaveBeenCalledWith("e1");
  });

  it("j/k skip events", async () => {
    const h = home();
    const engine = indexedEngine([timed("t1", h, 600, 60, { title: "A" }), timed("t3", h + 2, 600, 60, { title: "B" })], { calendars: calendars(), events: [meeting("e1", h + 1, 600, 60)] });
    const m = await mountCalendar(engine, reactiveView({ view: "week" }), { keys: true });
    mounted.unmount = m.unmount;
    await m.untilQuiet();
    const titleOf = (el: Element | null) => el?.closest(".card")?.querySelector("[data-task-title]")?.textContent;
    m.calendar.focusScroller();
    await userEvent.keyboard("j");
    expect(titleOf(document.activeElement)).toBe("A");
    await userEvent.keyboard("j");
    expect(titleOf(document.activeElement)).toBe("B");
  });

  it("the rubber band never selects an event", async () => {
    await bandChunk.loadBand();
    const h = home();
    const m = await mount([timed("t1", h + 1, 600, 60)], {}, { selection: true, calendars: calendars(), events: [meeting("e1", h + 2, 600, 60)] });
    const day = (d: number) => rect(document.querySelector(`.ribbon .day[data-date="${isoOf(d)}"]`)!);
    const from = { x: day(h + 1).left + 4, y: day(h + 1).top + 540 };
    const to = { x: day(h + 2).right - 4, y: day(h + 2).top + 720 };
    const p = press(from.x, from.y, { shiftKey: true });
    await p.to(from.x + 10, from.y + 5, { shiftKey: true });
    await p.to(to.x, to.y, { shiftKey: true });
    p.up(to.x, to.y, { shiftKey: true });
    await frames(2);
    expect(m.selection!.ids().map((i) => i.replace("*", ""))).toEqual(["t1"]);
  });

  it("an all-day event is a bar in the header", async () => {
    const h = home();
    await mount([], {}, { calendars: calendars(), events: [externalEvent("e2", { title: "Offsite", scheduleKind: ScheduleKind.ALL_DAY, startDate: isoOf(h + 1), endDate: isoOf(h + 2) })] });
    const bar = eventEl("e2")!;
    expect(bar.closest("[data-header-box]")).not.toBeNull();
    expect(bar.textContent).toContain("Offsite");
    // It spans its two days.
    const cell = rect(document.querySelector(`.ribbon .date-cell[data-date="${isoOf(h + 1)}"]`)!);
    expect(rect(bar).width).toBeGreaterThan(cell.width * 1.5);
    expect(bar.querySelector("input[type=checkbox]")).toBeNull();
  });

  it("a hidden calendar's events vanish without a reload", async () => {
    const h = home();
    const m = await mount([], {}, { calendars: calendars(), events: [meeting("e1", h + 1, 600, 60)] });
    expect(eventEl("e1")).not.toBeNull();
    m.engine.externalCalendarRows.set("c1", create(ExternalCalendarSchema, { ...m.engine.externalCalendarRows.get("c1")!, hidden: true }));
    await expect.poll(() => eventEl("e1")).toBeNull();
  });

  it("the day ring counts tasks only", async () => {
    const h = home();
    await mount([timed("t1", h + 1, 600, 60, { status: TaskStatus.DONE }), timed("t3", h + 1, 840, 60)], {}, { calendars: calendars(), events: [meeting("e1", h + 1, 720, 60)] });
    const label = () => document.querySelector(`.date-cell[data-date="${isoOf(h + 1)}"] [aria-label$="tasks done"]`)?.getAttribute("aria-label");
    await expect.poll(label).toBe("1 of 2 tasks done");
  });

  it("the view menu's Calendars item opens the window, which stays open across toggles; a dot shows for a reconnect account", async () => {
    const engine = indexedEngine([], {
      accounts: [calendarAccount("a1", { email: "work@example.com", state: CalendarAccountState.OK })],
      calendars: [externalCalendar("c1", { accountId: "a1", name: "Meetings" }), externalCalendar("c2", { accountId: "a1", name: "Team", sortKey: "b" })],
    });
    const m = await mountCalendar(engine, reactiveView({ view: "week" }));
    mounted.unmount = m.unmount;
    await m.untilQuiet();
    const viewButton = document.querySelector<HTMLElement>('button[aria-label^="Calendar view:"]')!;
    expect(document.querySelector("[data-calendars-attention]")).toBeNull();
    viewButton.click();
    const item = () => document.querySelector<HTMLElement>('[role="menuitem"][aria-label="Calendars"]') ?? [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((el) => el.textContent?.includes("Calendars"));
    await expect.poll(item).toBeTruthy();
    item()!.click();
    const win = () => document.querySelector<HTMLElement>('[role="dialog"][aria-label="Calendars"]');
    await expect.poll(win).not.toBeNull();
    win()!.querySelector<HTMLElement>('[data-calendar-id="c1"] [role="checkbox"]')!.click();
    await expect.poll(() => engine.externalCalendarRows.get("c1")?.hidden).toBe(true);
    win()!.querySelector<HTMLElement>('[data-calendar-id="c2"] [role="checkbox"]')!.click();
    await expect.poll(() => engine.externalCalendarRows.get("c2")?.hidden).toBe(true);
    expect(win()).not.toBeNull();
    await userEvent.keyboard("{Escape}");
    await expect.poll(win).toBeNull();
    engine.calendarAccountRows.set("a1", calendarAccount("a1", { email: "work@example.com", state: CalendarAccountState.RECONNECT }));
    await expect.poll(() => document.querySelector("[data-calendars-attention]")).not.toBeNull();
  });

  it("the Calendars window takes focus on its first switch when it opens (⌘K too), and gives it back to its button on Esc", async () => {
    const engine = indexedEngine([], {
      accounts: [calendarAccount("a1", { email: "work@example.com" })],
      calendars: [externalCalendar("c1", { accountId: "a1", name: "Meetings" })],
    });
    const m = await mountCalendar(engine, reactiveView({ view: "week" }));
    mounted.unmount = m.unmount;
    await m.untilQuiet();
    m.commands.run("calendars.open");
    const first = () => document.querySelector<HTMLElement>('[role="dialog"][aria-label="Calendars"] [data-calendar-id="c1"] [role="checkbox"]');
    await expect.poll(() => document.activeElement === first() && first() !== null).toBe(true);
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => document.querySelector('[role="dialog"][aria-label="Calendars"]')).toBeNull();
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Calendar view: Week");
  });

  it("a task bar dropped between two others beside an all-day event lands where its preview showed; the event bar stays below the tasks", async () => {
    const h = home();
    const day = isoOf(h + 1);
    const m = await mount([allDay("a", h + 1, h + 1), allDay("b", h + 1, h + 1), allDay("c", h + 1, h + 1)], { headerLanes: 5 }, {
      calendars: calendars(),
      events: [externalEvent("aa-offsite", { title: "Offsite", scheduleKind: ScheduleKind.ALL_DAY, startDate: day, endDate: day })],
    });
    const top = (el: Element) => Math.round(rect(el).top);
    const offsite = () => eventEl("aa-offsite")!;
    expect(["a", "b", "c"].every((id) => top(m.button(id)) < top(offsite()))).toBe(true);
    const rb = rect(m.button("b"));
    const rc = rect(m.button("c"));
    const x = rc.left + m.colW / 2;
    const drag = press(x, rc.top + rc.height / 2);
    await drag.to(x, rc.top - 4);
    await drag.to(x, rb.top + 2); // just below the a / b gap's line: c between a and b
    drag.up();
    await frames(2);
    expect(m.engine.calls).toHaveLength(1);
    const order = ["a", "b", "c"].sort((p, q) => top(m.button(p)) - top(m.button(q)));
    expect(order).toEqual(["a", "c", "b"]);
    expect(["a", "b", "c"].every((id) => top(m.button(id)) < top(offsite()))).toBe(true);
  });
});

