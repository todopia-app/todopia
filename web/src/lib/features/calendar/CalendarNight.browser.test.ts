import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cdp, server, userEvent } from "vitest/browser";
import "../../ui/tokens.css";
import { RepeatMode, ScheduleKind, TaskStatus, TimeFormat, type UserSettings } from "../../core/pb/todopia/sync/v1/entities_pb";
import { atWallTime, dateOfEpochDay, epochDayOfIso, timestampOf } from "../../core/time";
import { SLOT_END, SLOT_START } from "../../model/ribbon";
import { axisOf, hiddenWhole, IDENTITY, NIGHT_HOLD_MS, place, STRIP_PX, yAt, type TimeAxis } from "../../model/time-axis";
import { indexedEngine, isoOf, mountCalendar, reactiveView, timed, today, ZONE } from "../../../../test/calendar-harness";
import { externalCalendar, externalEvent, settings, task } from "../../../../test/sync-fixtures";
import type { CalendarViewState } from "../../model/calendar-view";
import type { Task } from "../../sync";
import type { ExternalEvent } from "../../core/pb/todopia/sync/v1/entities_pb";
import { center, frames, press } from "../../../../test/gestures-harness";
import { loadDraft } from "./draft-chunk";
import { loadedNight, loadNight } from "./night-chunk";

// `place` and `hiddenWhole` are the real ones, counted: an unrelated settings change must not place anything again.
vi.mock("../../model/time-axis", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../model/time-axis")>();
  return { ...real, place: vi.fn(real.place), hiddenWhole: vi.fn(real.hiddenWhole) };
});
// The night chunk's loaders, real unless a test makes one fail.
vi.mock("./night-chunk", async (importOriginal) => {
  const real = await importOriginal<typeof import("./night-chunk")>();
  return { loadNight: vi.fn(real.loadNight), loadedNight: vi.fn(real.loadedNight) };
});

// The grid on the night axis ("Hide the night", spec 2026-11-30 §3.1, §3.2, §8 cases 1–10, 26–28): cards, events, the
// draft, the now line, the hour lines and the hour labels follow `model/time-axis`; an item wholly inside a collapsed
// piece is not drawn. Expected places come from `yAt` and the body's measured box (its px per minute is derived from
// its height), with a pixel of tolerance, never from design values.

const NIGHT: Partial<UserSettings> = { nightHidden: true, nightStartMin: 60, nightEndMin: 420 };

let unmount: (() => void) | undefined;
beforeEach(async () => {
  await loadDraft();
  await loadNight();
});
afterEach(() => {
  unmount?.();
  unmount = undefined;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function mountNight(
  tasks: Task[],
  o: { night?: Partial<UserSettings>; view?: Partial<CalendarViewState>; events?: ExternalEvent[] } = {},
) {
  const engine = indexedEngine(tasks, o.events ? { calendars: [externalCalendar("c1", { name: "Meetings", color: "blue" })], events: o.events } : {});
  engine.settings.set("s1", settings("s1", "u1", o.night ?? NIGHT));
  const view = reactiveView(o.view ?? { view: "week" });
  const m = await mountCalendar(engine, view, { userId: "u1" });
  unmount = m.unmount;
  await m.untilQuiet();
  const body = m.el.querySelector<HTMLElement>(".body")!;
  /** The px per minute the body is laid out at, from its height on `axis`. */
  const pxOn = (axis: TimeAxis) => {
    const strips = axis.collapsed ? axis.pieces.length : 0;
    let hidden = 0;
    if (axis.collapsed) for (const p of axis.pieces) hidden += p.to - p.from;
    return (body.getBoundingClientRect().height - strips * STRIP_PX) / (1440 - hidden);
  };
  /** An element's top and bottom relative to the body's top. */
  const box = (el: Element) => {
    const r = el.getBoundingClientRect();
    const top = body.getBoundingClientRect().top;
    return { top: r.top - top, bottom: r.bottom - top, mid: (r.top + r.bottom) / 2 - top };
  };
  const card = (id: string) => m.el.querySelector<HTMLElement>(`[data-task-id="${id}"]`)?.closest<HTMLElement>(".card") ?? null;
  const hours = () => [...m.el.querySelectorAll<HTMLElement>(".gutter .hour")].map((e) => Number(e.style.getPropertyValue("--hour")));
  return { m, engine, view, body, pxOn, box, card, hours };
}

type Mounted = Awaited<ReturnType<typeof mountNight>>;

/** The card spans `yAt(start)` … `yAt(end)` on `axis`, less its insets in the slot (`SLOT_START`, `SLOT_END`). */
function expectSpan(n: Mounted, el: Element, axis: TimeAxis, start: number, end: number) {
  const px = n.pxOn(axis);
  const b = n.box(el);
  expect(Math.abs(b.top - SLOT_START - yAt(axis, start, px))).toBeLessThanOrEqual(1);
  const floor = parseFloat(getComputedStyle(el).minHeight) || 0; // a short card is never drawn lower than this
  expect(Math.abs(b.bottom - Math.max(yAt(axis, end, px) - SLOT_END, b.top + floor))).toBeLessThanOrEqual(1);
}

const night = (start: number, end: number) => axisOf({ hidden: true, start, end }, false);

/**
 * Pins the wall clock at the start of a minute of today (only `Date`, still advancing; `afterEach` restores it), before
 * the mount: the calendar's minute tick places the now line again (two `place` calls, at the new minute), and from a
 * minute's start the next tick is past the test's timeout, so a count of `place` calls counts what the test did. Unpinned,
 * a tick inside the counted window failed the count on a loaded CI runner (main e4fa12e3).
 */
function pinClock(minute = 900) {
  vi.useFakeTimers({ now: atWallTime(dateOfEpochDay(today()), minute, ZONE).epochMilliseconds, toFake: ["Date"], shouldAdvanceTime: true });
}

describe("the grid on the night axis", () => {
  it("places cards by the axis, hides those wholly in the night and draws those crossing it as one box", async () => {
    const d = today();
    const n = await mountNight([timed("t1", d, 540, 60), timed("t2", d, 120, 60), timed("t3", d, 30, 150), timed("t4", d, 30, 450), timed("t5", d, 60, 360)]);
    const axis = night(60, 420);
    expect(n.body.classList.contains("night")).toBe(true);
    expectSpan(n, n.card("t1")!, axis, 540, 600);
    expect(n.card("t2")).toBeNull(); // 02:00–03:00: wholly inside, counted on the strip (Task 6), not drawn
    expect(n.card("t5")).toBeNull(); // exactly the piece: inside
    expectSpan(n, n.card("t3")!, axis, 30, 180); // crosses the strip's top edge: continuous into the strip
    expectSpan(n, n.card("t4")!, axis, 30, 480); // spans the whole piece: across the strip
    // The cards keep their minutes (`--start-min`), which the e2e and the budgets read.
    expect(n.card("t1")!.style.getPropertyValue("--start-min")).toBe("540");
  });

  it("an external event wholly in the night is not drawn; one outside is placed by the axis", async () => {
    const d = today();
    const meeting = (id: string, minute: number, dur: number) =>
      externalEvent(id, {
        title: `Meeting ${id}`,
        calendarId: "c1",
        scheduleKind: ScheduleKind.TIMED,
        startAt: timestampOf(atWallTime(dateOfEpochDay(d), minute, ZONE)),
        endAt: timestampOf(atWallTime(dateOfEpochDay(d), minute + dur, ZONE)),
        tz: ZONE,
      });
    const n = await mountNight([], { events: [meeting("e1", 120, 60), meeting("e2", 600, 30)] });
    expect(n.m.el.querySelector('[data-event-id="e1"]')).toBeNull();
    expectSpan(n, n.m.el.querySelector('[data-event-id="e2"]')!, night(60, 420), 600, 630);
  });

  it("hour labels and hour lines inside the night or on its edges are omitted; the rest sit on the axis", async () => {
    const n = await mountNight([]);
    const axis = night(60, 420);
    const px = n.pxOn(axis);
    // Labels 1 … 7 are the strip's edges and inside it (its own label replaces them, Task 6).
    expect(n.hours()).toEqual(Array.from({ length: 16 }, (_, i) => i + 8));
    const eight = [...n.m.el.querySelectorAll<HTMLElement>(".gutter .hour")].find((e) => e.style.getPropertyValue("--hour") === "8")!;
    expect(Math.abs(n.box(eight).mid - yAt(axis, 480, px))).toBeLessThanOrEqual(1);
    // One body-wide layer of lines (not a gradient per column), there with the first frame: none inside the night.
    const layer = n.m.el.querySelectorAll("[data-hour-lines]");
    expect(layer).toHaveLength(1);
    const lines = [...layer[0]!.querySelectorAll<HTMLElement>("[data-hour]")];
    const at = lines.map((l) => Number(l.dataset.hour));
    expect(at.length).toBeLessThanOrEqual(23);
    for (const h of [1, 2, 3, 4, 5, 6]) expect(at).not.toContain(h);
    for (const h of [0, 7, 8, 12, 23]) expect(at).toContain(h);
    for (const l of lines) expect(Math.abs(n.box(l).top - yAt(axis, Number(l.dataset.hour) * 60, px))).toBeLessThanOrEqual(1);
    expect(getComputedStyle(n.m.el.querySelector(".day")!).backgroundImage).toBe("none");
  });

  it("the now line runs across the strip at its proportion", async () => {
    const d = today();
    vi.useFakeTimers({ now: atWallTime(dateOfEpochDay(d), 180, ZONE).epochMilliseconds, toFake: ["Date"], shouldAdvanceTime: true });
    const n = await mountNight([], { view: { view: "day" } });
    const axis = night(60, 420);
    const px = n.pxOn(axis);
    const line = n.m.el.querySelector<HTMLElement>(".day .now.line")!;
    const y = n.box(line).mid;
    expect(y).toBeGreaterThan(yAt(axis, 60, px));
    expect(y).toBeLessThan(yAt(axis, 60, px) + STRIP_PX);
    expect(Math.abs(y - yAt(axis, 180, px))).toBeLessThanOrEqual(1);
    expect(n.m.el.querySelector(".gutter .now.dot")).toBeNull();
    n.m.commands.run("calendar.next");
    await n.m.untilQuiet();
    expect(Math.abs(n.box(n.m.el.querySelector(".gutter .now.dot")!).mid - yAt(axis, 180, px))).toBeLessThanOrEqual(1);
  });

  it("no zero-length strip: a night from midnight is one piece at the top", async () => {
    const d = today();
    const n = await mountNight([timed("t1", d, 540, 60), timed("t2", d, 0, 60)], { night: { nightHidden: true, nightStartMin: 0, nightEndMin: 480 } });
    const axis = night(0, 480);
    expect(axis.pieces).toHaveLength(1);
    expect(getComputedStyle(n.body).getPropertyValue("--strips").trim()).toBe("1");
    expect(n.card("t2")).toBeNull();
    expectSpan(n, n.card("t1")!, axis, 540, 600);
    expect(n.hours()).toEqual(Array.from({ length: 15 }, (_, i) => i + 9));
  });

  it("places on a spring-forward day by wall-clock minutes (Europe/Berlin, 2027-03-28)", async () => {
    const zone = "Europe/Berlin";
    const real = Intl.DateTimeFormat.prototype.resolvedOptions;
    vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockImplementation(function (this: Intl.DateTimeFormat) {
      return { ...real.call(this), timeZone: zone };
    });
    const day = epochDayOfIso("2027-03-28")!;
    const at = (id: string, from: number, to: number): Task =>
      task(id, {
        title: id,
        listId: "inbox",
        status: TaskStatus.TODO,
        scheduleKind: ScheduleKind.TIMED,
        startAt: timestampOf(atWallTime(dateOfEpochDay(day), from, zone)),
        endAt: timestampOf(atWallTime(dateOfEpochDay(day), to, zone)),
        tz: zone,
      });
    const n = await mountNight([at("t1", 540, 600), at("t2", 180, 240), at("t3", 30, 210)], { view: { view: "day" } });
    n.view.scrollTo({ day });
    await n.m.untilQuiet();
    await expect.poll(() => n.m.leftDate()).toBe("2027-03-28");
    const axis = night(60, 420);
    expectSpan(n, n.card("t1")!, axis, 540, 600);
    expect(n.card("t2")).toBeNull();
    expectSpan(n, n.card("t3")!, axis, 30, 210);
  });

  it("the draft's grid form sits on the axis", async () => {
    const n = await mountNight([], { view: { view: "day" } });
    n.m.calendar.openDraftAtSlot();
    await expect.poll(() => n.m.el.querySelector("[data-draft]")).not.toBeNull();
    const draft = n.m.el.querySelector<HTMLElement>("[data-draft]")!;
    const axis = night(60, 420);
    const px = n.pxOn(axis);
    const start = Number(draft.style.getPropertyValue("--start-min"));
    const end = start + Number(draft.style.getPropertyValue("--dur-min"));
    const b = n.box(draft);
    expect(Math.abs(b.top - SLOT_START - yAt(axis, start, px))).toBeLessThanOrEqual(1);
    const floor = parseFloat(getComputedStyle(draft).minHeight) || 0;
    // Its foot at the slot's, as the card it becomes, or at its minimum height.
    expect(Math.abs(b.bottom - Math.max(yAt(axis, end, px) - SLOT_END, yAt(axis, start, px) + SLOT_START + floor))).toBeLessThanOrEqual(1);
  });

  it("the gutter marks of the draft's start and end sit on the axis, as the hour labels do", async () => {
    const n = await mountNight([], { view: { view: "day" } });
    n.m.calendar.openDraftAtSlot();
    await expect.poll(() => n.m.el.querySelectorAll("[data-gutter-mark]")).toHaveLength(2);
    const draft = n.m.el.querySelector<HTMLElement>("[data-draft]")!;
    const axis = night(60, 420);
    const px = n.pxOn(axis);
    const start = Number(draft.style.getPropertyValue("--start-min"));
    const end = start + Number(draft.style.getPropertyValue("--dur-min"));
    const [a, b] = [...n.m.el.querySelectorAll<HTMLElement>("[data-gutter-mark]")];
    expect(Math.abs(n.box(a!).mid - yAt(axis, start, px))).toBeLessThanOrEqual(1);
    expect(Math.abs(n.box(b!).mid - yAt(axis, end, px))).toBeLessThanOrEqual(1);
  });

  it("an open night lays everything out linearly again: every card and label back, a line per hour at its linear place", async () => {
    const d = today();
    const n = await mountNight([timed("t1", d, 540, 60), timed("t2", d, 120, 60)]);
    expect(n.card("t2")).toBeNull();
    n.view.setNightOpen(true);
    await n.m.untilQuiet();
    expect(n.body.classList.contains("night")).toBe(false);
    // The line layer stays (the open night's hours are dimmed there, owner 2026-11-30), every line on the linear day.
    const lines = [...n.m.el.querySelectorAll<HTMLElement>("[data-hour-lines] [data-hour]")];
    expect(lines).toHaveLength(24);
    for (const l of lines) expect(Math.abs(n.box(l).top - Number(l.dataset.hour) * 60 * n.pxOn(IDENTITY))).toBeLessThanOrEqual(1);
    expectSpan(n, n.card("t1")!, IDENTITY, 540, 600);
    expectSpan(n, n.card("t2")!, IDENTITY, 120, 180);
    expect(n.hours()).toEqual(Array.from({ length: 23 }, (_, i) => i + 1));
    n.view.setNightOpen(false);
    await n.m.untilQuiet();
    expect(n.card("t2")).toBeNull();
  });

  it("while a gesture holds the ribbon, the grid keeps the axis it shows; the new one lands at the release", async () => {
    const d = today();
    const n = await mountNight([timed("t1", d, 540, 60), timed("t2", d, 120, 60)], { night: { nightHidden: false, nightStartMin: 60, nightEndMin: 420 } });
    // On screen whatever the hour (the calendar opens on now at a third of the grid: after about 14:00, 09:00 is above it).
    n.m.el.scrollTop = 0;
    await n.m.untilQuiet();
    const from = center(n.card("t1")!);
    const drag = press(from.x, from.y);
    await drag.to(from.x, from.y + 40);
    n.engine.settings.set("s1", settings("s1", "u1", NIGHT));
    await frames(3);
    // The body still shows the whole day: so do its cards, labels and lines.
    expect(n.body.classList.contains("night")).toBe(false);
    expect(n.card("t2")).not.toBeNull();
    expect(n.card("t2")!.style.getPropertyValue("--y-vis")).toBe("");
    expect(n.m.el.querySelector("[data-hour-lines]")).toBeNull();
    expect(n.hours()).toHaveLength(23);
    drag.up();
    await n.m.untilQuiet();
    expect(n.body.classList.contains("night")).toBe(true);
    expect(n.card("t2")).toBeNull();
    expect(n.m.el.querySelector("[data-hour-lines]")).not.toBeNull();
    const t1 = n.card("t1")!;
    const start = Number(t1.style.getPropertyValue("--start-min"));
    expectSpan(n, t1, night(60, 420), start, start + 60);
  });

  it("a wrapped night (23:00–07:00) hides both pieces: cards in either are not drawn, labels 23 and 1–7 omitted", async () => {
    const d = today();
    const n = await mountNight([timed("t1", d, 1410, 15), timed("t2", d, 120, 60), timed("t3", d, 1320, 90), timed("t4", d, 540, 60)], {
      night: { nightHidden: true, nightStartMin: 1380, nightEndMin: 420 },
    });
    const axis = night(1380, 420);
    expect(axis.pieces).toHaveLength(2);
    expect(getComputedStyle(n.body).getPropertyValue("--strips").trim()).toBe("2");
    expect(n.card("t1")).toBeNull(); // 23:30–23:45: in the bottom piece
    expect(n.card("t2")).toBeNull(); // 02:00–03:00: in the top piece
    expectSpan(n, n.card("t3")!, axis, 1320, 1410); // 22:00–23:30: across the bottom piece's top edge
    expectSpan(n, n.card("t4")!, axis, 540, 600);
    expect(n.hours()).toEqual(Array.from({ length: 15 }, (_, i) => i + 8));
    const lines = [...n.m.el.querySelectorAll<HTMLElement>("[data-hour-lines] [data-hour]")].map((l) => Number(l.dataset.hour));
    for (const h of [0, 1, 6, 23]) expect(lines).not.toContain(h);
    for (const h of [7, 22]) expect(lines).toContain(h);
  });

  it("a night ending at midnight (22:00–00:00) is one piece at the bottom", async () => {
    const d = today();
    const n = await mountNight([timed("t1", d, 1350, 30), timed("t2", d, 540, 60)], { night: { nightHidden: true, nightStartMin: 1320, nightEndMin: 0 } });
    const axis = night(1320, 0);
    expect(axis.pieces).toEqual([{ from: 1320, to: 1440 }]);
    expect(getComputedStyle(n.body).getPropertyValue("--strips").trim()).toBe("1");
    expect(n.card("t1")).toBeNull();
    expectSpan(n, n.card("t2")!, axis, 540, 600);
    expect(n.hours()).toEqual(Array.from({ length: 21 }, (_, i) => i + 1));
  });

  it("zero-length and short items inside are hidden by their real minutes; one at the night's end is drawn", async () => {
    const d = today();
    const n = await mountNight([timed("t1", d, 120, 0), timed("t2", d, 410, 10), timed("t3", d, 420, 0)]);
    expect(n.card("t1")).toBeNull(); // 02:00, no length
    expect(n.card("t2")).toBeNull(); // 06:50–07:00, shorter than MIN_PACK_MIN
    expectSpan(n, n.card("t3")!, night(60, 420), 420, 435); // 07:00, drawn MIN_PACK_MIN long
  });

  it("a repeating series' virtual occurrences in the night are hidden, outside they are drawn", async () => {
    const d = today();
    const daily = (id: string, minute: number) => timed(id, d, minute, 60, { title: id, rrule: "FREQ=DAILY;COUNT=3", repeatMode: RepeatMode.DUE });
    const n = await mountNight([daily("t1", 120), daily("t3", 540)], { view: { view: "days", days: 3 } });
    const occ = (id: string, day: number) => n.m.el.querySelector<HTMLElement>(`.card[data-key="${CSS.escape(`${id}/${isoOf(day)}`)}"]`);
    expect(n.m.el.querySelector('.card[data-key="t1"]')).toBeNull();
    expect(occ("t1", d + 1)).toBeNull();
    expect(occ("t1", d + 2)).toBeNull();
    const v = occ("t3", d + 1)!;
    expect(v.classList.contains("virtual")).toBe(true);
    expectSpan(n, v, night(60, 420), 540, 600);
  });

  it("an unrelated settings change keeps the axis: nothing is placed or filtered again", async () => {
    pinClock();
    const d = today();
    const n = await mountNight([timed("t1", d, 540, 60), timed("t3", d, 30, 150)]);
    await frames(2);
    vi.mocked(place).mockClear();
    vi.mocked(hiddenWhole).mockClear();
    n.engine.settings.set("s1", settings("s1", "u1", { ...NIGHT, highlightWeekends: true, motto: "Calm" }));
    await expect.poll(() => n.m.el.querySelector(".day.weekend")).not.toBeNull(); // the change landed
    await frames(2);
    expect(vi.mocked(place)).not.toHaveBeenCalled();
    expect(vi.mocked(hiddenWhole)).not.toHaveBeenCalled();
    expect(n.body.classList.contains("night")).toBe(true);
  });

  it("a drop that collapses a night the gesture held open places the grid once more, not once per equal axis", async () => {
    pinClock();
    const d = today();
    const n = await mountNight([timed("t1", d, 540, 60), timed("t2", d, 600, 60), timed("t3", d, 720, 60), timed("t4", d + 1, 660, 60)]);
    n.m.el.scrollTop = 0;
    await n.m.untilQuiet();
    const shut = night(60, 420);
    const open = axisOf({ hidden: true, start: 60, end: 420 }, true);
    const from = center(n.card("t1")!);
    const drag = press(from.x, from.y);
    await drag.to(from.x, from.y + 10);
    const top = n.body.getBoundingClientRect().top;
    await drag.to(from.x, top + yAt(shut, 60, n.pxOn(shut)) + STRIP_PX / 2);
    await new Promise((r) => setTimeout(r, NIGHT_HOLD_MS + 100));
    await frames(2);
    expect(n.body.classList.contains("night")).toBe(false);
    await drag.to(from.x, n.body.getBoundingClientRect().top + yAt(open, 600, n.pxOn(open)) + 2);
    await frames(2);
    vi.mocked(place).mockClear();
    drag.up();
    await n.m.untilQuiet();
    await frames(2);
    expect(n.body.classList.contains("night")).toBe(true);
    const dropped = vi.mocked(place).mock.calls.length;
    // One collapse pass, the reference: the user's own open and collapse of the same grid.
    n.view.setNightOpen(true);
    await n.m.untilQuiet();
    vi.mocked(place).mockClear();
    n.view.setNightOpen(false);
    await n.m.untilQuiet();
    await frames(2);
    const pass = vi.mocked(place).mock.calls.length;
    expect(pass).toBeGreaterThan(0);
    // One pass, plus the moved card's start and end twice more: the ghost's gutter marks in the collapse's flush (the
    // gesture ends before its command runs) and the card's own new place once the command lands.
    expect(dropped).toBeLessThanOrEqual(pass + 4);
  });

  it("the store hydrating with the night hidden renders the grid once, on the night axis: no card mounted then removed", async () => {
    // The app's start: the calendar mounts on an empty store, then the engine's hydrate fills the settings row and the
    // tasks in one task. The first render of the cards must already be on the night axis (budget: first paint, §10).
    const d = today();
    const engine = indexedEngine([]);
    const m = await mountCalendar(engine, reactiveView({ view: "week" }), { userId: "u1" });
    unmount = m.unmount;
    await m.untilQuiet();
    const added = new Set<string>();
    const removed = new Set<string>();
    const ids = (nodes: NodeList) =>
      [...nodes].flatMap((n) => (n instanceof Element ? [...(n.matches("[data-task-id]") ? [n] : []), ...n.querySelectorAll("[data-task-id]")] : [])).map((e) => e.getAttribute("data-task-id")!);
    const observer = new MutationObserver((rs) => {
      for (const r of rs) {
        for (const id of ids(r.addedNodes)) added.add(id);
        for (const id of ids(r.removedNodes)) removed.add(id);
      }
    });
    observer.observe(m.el, { childList: true, subtree: true });
    engine.settings.set("s1", settings("s1", "u1", NIGHT));
    for (const t of [timed("t1", d, 540, 60), timed("t2", d, 120, 60)]) engine.tasks.set(t.id, t);
    await m.untilQuiet();
    observer.disconnect();
    expect(m.el.querySelector(".body")!.classList.contains("night")).toBe(true);
    expect([...added]).toEqual(["t1"]); // 02:00–03:00 is wholly inside the night: never mounted
    expect([...removed]).toEqual([]);
  });

  it("off is today's grid: no night class, no line layer, every card at its linear place", async () => {
    const d = today();
    const n = await mountNight([timed("t1", d, 540, 60), timed("t2", d, 120, 60)], { night: { nightHidden: false, nightStartMin: 60, nightEndMin: 420 } });
    expect(n.body.classList.contains("night")).toBe(false);
    expect(n.body.style.getPropertyValue("--vis-min")).toBe("");
    expect(n.m.el.querySelector("[data-hour-lines]")).toBeNull();
    expect(n.card("t1")!.style.getPropertyValue("--y-vis")).toBe("");
    expectSpan(n, n.card("t2")!, IDENTITY, 120, 180);
    expect(getComputedStyle(n.m.el.querySelector(".day")!).backgroundImage).not.toBe("none");
    expect(n.hours()).toHaveLength(23);
  });
});

// The night strip, its chips, the gutter's label, open / collapse and the handles (spec 2026-11-30 §2, §5 Handles, §6
// Focus order, §8 cases 1, 2, 25, 26, 28, 30): the night chunk's parts mounted by the calendar. Places from `yAt` and
// measured boxes; the commands counted through `commands.run`.
describe("the night strip", () => {
  const H24: Partial<UserSettings> = { ...NIGHT, timeFormat: TimeFormat.H24 };

  /** Mounted at 1 px a minute (above the zoom floor of the harness's box), scrolled to the day's top. */
  async function mountStrip(tasks: Task[], o: { night?: Partial<UserSettings>; view?: Partial<CalendarViewState> } = {}) {
    const n = await mountNight(tasks, { night: o.night ?? H24, view: { view: "days", days: 3, pxPerMin: 1, ...o.view } });
    n.m.el.scrollTop = 0;
    await n.m.untilQuiet();
    const strips = () => [...n.m.el.querySelectorAll<HTMLElement>("[data-night-strip]")];
    const chips = (day: number) => [...n.m.el.querySelectorAll<HTMLElement>(`.column[data-day="${day}"] [data-night-chip]`)].map((c) => c.textContent?.trim());
    const label = () => n.m.el.querySelector<HTMLButtonElement>("button[data-night-label]");
    const handle = (name: "Night starts" | "Night ends") => n.m.el.querySelector<HTMLElement>(`[role=slider][aria-label="${name}"]`)!;
    const collapse = () => n.m.el.querySelector<HTMLElement>('button[aria-label="Collapse night hours"]');
    const run = vi.spyOn(n.m.commands, "run");
    return { ...n, strips, chips, label, handle, collapse, run };
  }

  const nightRuns = (run: { mock: { calls: unknown[][] } }) => run.mock.calls.filter((c) => c[0] === "calendar.nightHours");

  it("chips count each day's hidden items on its strip, none at 0; the label names the range and the items on screen", async () => {
    const d = today();
    const n = await mountStrip([timed("t1", d, 120, 60), timed("t2", d, 300, 30), timed("t3", d + 1, 200, 15), timed("t4", d + 2, 30, 450), timed("t5", d, 540, 60)]);
    expect(n.strips()).toHaveLength(1);
    expect(n.chips(d)).toEqual(["2"]);
    expect(n.chips(d + 1)).toEqual(["1"]);
    expect(n.chips(d + 2)).toEqual([]); // t4 spans the night: drawn, not counted
    expect(n.label()!.getAttribute("aria-label")).toBe("Show night hours, 01:00–07:00, 3 items hidden");
    // The chip sits on the strip.
    const chip = n.m.el.querySelector<HTMLElement>(`.column[data-day="${d}"] [data-night-chip]`)!.getBoundingClientRect();
    const strip = n.strips()[0]!.getBoundingClientRect();
    expect(chip.top).toBeGreaterThanOrEqual(strip.top - 1);
    expect(chip.bottom).toBeLessThanOrEqual(strip.bottom + 1);
  });

  it("a click on the strip opens the night, the strip's top staying at the same place on screen", async () => {
    const n = await mountStrip([timed("t1", today(), 120, 60)]);
    const column = n.m.el.querySelector<HTMLElement>(`.day[data-date="${isoOf(today())}"]`)!.getBoundingClientRect();
    const top = n.strips()[0]!.getBoundingClientRect().top;
    press(column.left + column.width / 2, top + STRIP_PX / 2).up();
    await expect.poll(() => n.view.nightOpen).toBe(true);
    await n.m.untilQuiet();
    expect(n.strips()).toHaveLength(0);
    const wash = n.m.el.querySelector("[data-night-wash]")!;
    expect(Math.abs(wash.getBoundingClientRect().top - top)).toBeLessThanOrEqual(1);
    expect(n.card("t1")).not.toBeNull();
    expect(n.m.el.querySelector("[data-draft]")).toBeNull(); // a strip is not a slot: its click draws nothing
    expect(nightRuns(n.run)).toHaveLength(0);
  });

  it("Enter on the label opens it; the two handles and the wake handle's collapse icon take its place, in Tab order; the icon collapses", async () => {
    const n = await mountStrip([]);
    n.label()!.focus();
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => n.view.nightOpen).toBe(true);
    expect(n.label()).toBeNull();
    await expect.poll(() => document.activeElement?.getAttribute("aria-label")).toBe("Collapse night hours");
    n.handle("Night starts").focus();
    await userEvent.tab();
    expect(document.activeElement).toBe(n.handle("Night ends"));
    // The icon (by focus: WebKit's Tab skips buttons unless the user turns on "Tab to highlight").
    if (server.browser === "chromium") {
      await userEvent.tab();
      expect(document.activeElement).toBe(n.collapse());
    } else n.collapse()!.focus();
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => n.view.nightOpen).toBe(false);
    await expect.poll(() => document.activeElement).toBe(n.label());
  });

  it("collapsed another way (⌘K, a gesture, a sync) while a handle or Collapse has the focus: the label takes it", async () => {
    const n = await mountStrip([]);
    for (const control of ["Night starts", "Collapse night hours"] as const) {
      n.view.setNightOpen(true);
      await n.m.untilQuiet();
      const el = control === "Collapse night hours" ? n.collapse()! : n.handle(control);
      el.focus();
      expect(document.activeElement).toBe(el);
      n.view.setNightOpen(false);
      await n.m.untilQuiet();
      expect(n.label()).not.toBeNull();
      expect(document.activeElement).toBe(n.label());
    }
  });

  it("collapsed while the focus is elsewhere: the focus stays where it was", async () => {
    const n = await mountStrip([]);
    const outside = document.createElement("button");
    outside.textContent = "Elsewhere";
    document.body.append(outside);
    try {
      n.view.setNightOpen(true);
      await n.m.untilQuiet();
      outside.focus();
      n.view.setNightOpen(false);
      await n.m.untilQuiet();
      expect(document.activeElement).toBe(outside);
      // A later mount of the label (the next collapse) takes no focus either.
      n.view.setNightOpen(true);
      await n.m.untilQuiet();
      n.view.setNightOpen(false);
      await n.m.untilQuiet();
      expect(document.activeElement).toBe(outside);
    } finally {
      outside.remove();
    }
  });

  it("dragging the end handle 60 px down previews live and runs one calendar.nightHours on release", async () => {
    const n = await mountStrip([]);
    n.view.setNightOpen(true);
    await n.m.untilQuiet();
    const px = n.pxOn(IDENTITY);
    const from = center(n.handle("Night ends"));
    const drag = press(from.x, from.y);
    await drag.to(from.x, from.y + 60 * px);
    expect(Math.abs(center(n.handle("Night ends")).y - (from.y + 60 * px))).toBeLessThanOrEqual(1);
    const wash = n.m.el.querySelector("[data-night-wash]")!;
    expect(Math.abs(n.box(wash).bottom - yAt(IDENTITY, 480, px))).toBeLessThanOrEqual(1);
    expect(nightRuns(n.run)).toHaveLength(0);
    drag.up();
    expect(nightRuns(n.run)).toEqual([["calendar.nightHours", { start: 60, end: 480 }]]);
    await expect.poll(() => n.handle("Night ends").getAttribute("aria-valuetext")).toBe("08:00");
  });

  it("Esc cancels a handle's drag: the preview goes, no command runs", async () => {
    const n = await mountStrip([]);
    n.view.setNightOpen(true);
    await n.m.untilQuiet();
    const px = n.pxOn(IDENTITY);
    const from = center(n.handle("Night ends"));
    const drag = press(from.x, from.y);
    await drag.to(from.x, from.y + 60 * px);
    await userEvent.keyboard("{Escape}");
    await frames(2);
    expect(Math.abs(center(n.handle("Night ends")).y - from.y)).toBeLessThanOrEqual(1);
    drag.up();
    await frames(2);
    expect(nightRuns(n.run)).toHaveLength(0);
    expect(n.view.nightOpen).toBe(true);
  });

  it("a handle cannot make an invalid range: the end dragged onto the start holds an hour after it", async () => {
    const n = await mountStrip([]);
    n.view.setNightOpen(true);
    await n.m.untilQuiet();
    const px = n.pxOn(IDENTITY);
    const from = center(n.handle("Night ends"));
    const drag = press(from.x, from.y);
    await drag.to(from.x, from.y - 300 * px); // 02:00: an hour after the start
    await drag.to(from.x, from.y - 360 * px); // 01:00, on the start: invalid, the handle holds
    expect(n.handle("Night ends").getAttribute("aria-valuetext")).toBe("02:00");
    await drag.to(from.x, from.y - 400 * px); // 00:20 → 00:15: a 23-hour night, still invalid
    expect(n.handle("Night ends").getAttribute("aria-valuetext")).toBe("02:00");
    drag.up();
    expect(nightRuns(n.run)).toEqual([["calendar.nightHours", { start: 60, end: 120 }]]);
  });

  it("from the default 23:00–07:00 the start handle dragged up to 01:00 crosses the 18-hour limit and lands there", async () => {
    const n = await mountStrip([], { night: { ...H24, nightStartMin: 1380, nightEndMin: 420 } });
    n.view.setNightOpen(true);
    await n.m.untilQuiet();
    n.m.el.scrollTop = n.m.el.scrollHeight; // 23:00 on screen
    await n.m.untilQuiet();
    const px = n.pxOn(IDENTITY);
    const top = n.body.getBoundingClientRect().top;
    const from = center(n.handle("Night starts"));
    expect(Math.abs(from.y - (top + 1380 * px))).toBeLessThanOrEqual(1);
    const drag = press(from.x, from.y);
    await drag.to(from.x, top + 900 * px); // 15:00: a 16-hour night
    expect(n.handle("Night starts").getAttribute("aria-valuetext")).toBe("15:00");
    await drag.to(from.x, top + 600 * px); // 10:00: 21 hours, invalid: holds at 15:00
    expect(n.handle("Night starts").getAttribute("aria-valuetext")).toBe("15:00");
    await drag.to(from.x, top + 60 * px); // 01:00: valid again
    expect(n.handle("Night starts").getAttribute("aria-valuetext")).toBe("01:00");
    drag.up();
    expect(nightRuns(n.run)).toEqual([["calendar.nightHours", { start: 60, end: 420 }]]);
  });

  it("a handle drags to the 18-hour maximum and holds there", async () => {
    const n = await mountStrip([], { night: { ...H24, nightStartMin: 1380, nightEndMin: 420 } });
    n.view.setNightOpen(true);
    await n.m.untilQuiet();
    const px = n.pxOn(IDENTITY);
    const top = n.body.getBoundingClientRect().top;
    const from = center(n.handle("Night ends"));
    const drag = press(from.x, from.y);
    await drag.to(from.x, top + 1020 * px); // 17:00: 18 hours
    await drag.to(from.x, top + 1080 * px); // 18:00: 19 hours, invalid
    expect(n.handle("Night ends").getAttribute("aria-valuetext")).toBe("17:00");
    drag.up();
    expect(nightRuns(n.run)).toEqual([["calendar.nightHours", { start: 1380, end: 1020 }]]);
  });

  it("the night collapsing ends a live handle drag without a command", async () => {
    const n = await mountStrip([]);
    n.view.setNightOpen(true);
    await n.m.untilQuiet();
    const px = n.pxOn(IDENTITY);
    const from = center(n.handle("Night ends"));
    const drag = press(from.x, from.y);
    await drag.to(from.x, from.y + 60 * px);
    n.view.setNightOpen(false);
    await frames(2);
    drag.up();
    await frames(2);
    expect(nightRuns(n.run)).toHaveLength(0);
    n.view.setNightOpen(true);
    await n.m.untilQuiet();
    expect(n.handle("Night ends").getAttribute("aria-valuetext")).toBe("07:00"); // no preview left behind
  });

  it("↑ / ↓ on a focused handle run one command per press, 15 minutes each", async () => {
    const n = await mountStrip([]);
    n.view.setNightOpen(true);
    await n.m.untilQuiet();
    n.handle("Night starts").focus();
    await userEvent.keyboard("{ArrowUp}");
    expect(nightRuns(n.run)).toEqual([["calendar.nightHours", { start: 45, end: 420 }]]);
    await expect.poll(() => n.handle("Night starts").getAttribute("aria-valuetext")).toBe("00:45");
    n.handle("Night ends").focus();
    await userEvent.keyboard("{ArrowDown}");
    expect(nightRuns(n.run).at(-1)).toEqual(["calendar.nightHours", { start: 45, end: 435 }]);
  });

  it("a key at a clamp runs no command", async () => {
    const n = await mountStrip([], { night: { ...H24, nightStartMin: 60, nightEndMin: 120 } });
    n.view.setNightOpen(true);
    await n.m.untilQuiet();
    n.handle("Night starts").focus();
    await userEvent.keyboard("{ArrowDown}"); // would make the night 45 minutes
    n.handle("Night ends").focus();
    await userEvent.keyboard("{ArrowUp}");
    expect(nightRuns(n.run)).toHaveLength(0);
  });

  for (const c of [
    { name: "a 24-hour wrapped night", night: { ...H24, nightStartMin: 1380, nightEndMin: 420 } },
    { name: "a 12-hour night from 12:30", night: { ...NIGHT, timeFormat: TimeFormat.H12, nightStartMin: 30, nightEndMin: 420 } },
  ]) {
    it(`${c.name}: the label, the collapse icon and the handles stay inside the ribbon, anchored at the gutter's left edge`, async () => {
      const n = await mountStrip([], { night: c.night, view: { pxPerMin: 0.01 } });
      const ribbon = n.m.el.getBoundingClientRect();
      const inside = (el: Element) => {
        const r = el.getBoundingClientRect();
        expect(r.left).toBeGreaterThanOrEqual(ribbon.left);
        expect(r.right).toBeLessThanOrEqual(ribbon.right);
        expect(r.top).toBeGreaterThanOrEqual(ribbon.top - 1);
        expect(r.bottom).toBeLessThanOrEqual(ribbon.bottom + 1);
      };
      inside(n.label()!);
      n.view.setNightOpen(true);
      await n.m.untilQuiet();
      n.m.el.scrollTop = 0;
      await n.m.untilQuiet();
      for (const h of ["Night starts", "Night ends"] as const) {
        n.handle(h).scrollIntoView({ block: "center" });
        await n.m.untilQuiet();
        inside(n.handle(h));
      }
      inside(n.collapse()!);
    });
  }

  // The owner's 2026-11-30 round (spec §2): the handles never clipped, no control over the hour labels, the open night's
  // hours dimmed, the controls shown on the gutter's hover, the open and the collapse in motion.
  it("a night from 00:00: the start handle hangs fully inside the body at its top line; one ending at 00:00: the wake handle above the bottom line", async () => {
    for (const night of [
      { ...H24, nightStartMin: 0, nightEndMin: 540 },
      { ...H24, nightStartMin: 1320, nightEndMin: 0 },
    ]) {
      const n = await mountStrip([], { night });
      n.view.setNightOpen(true);
      await n.m.untilQuiet();
      const which = night.nightStartMin === 0 ? "Night starts" : "Night ends";
      n.m.el.scrollTop = which === "Night starts" ? 0 : n.m.el.scrollHeight;
      await n.m.untilQuiet();
      const body = n.body.getBoundingClientRect();
      const h = n.handle(which).getBoundingClientRect();
      expect(h.top).toBeGreaterThanOrEqual(body.top - 0.5);
      expect(h.bottom).toBeLessThanOrEqual(body.bottom + 0.5);
      if (which === "Night starts") expect(h.top - body.top).toBeLessThanOrEqual(1);
      else expect(body.bottom - h.bottom).toBeLessThanOrEqual(1);
      // Not under the all-day lane: the point at its middle is the handle.
      expect(document.elementFromPoint(h.left + h.width / 2, h.top + h.height / 2)?.closest("[role=slider]")).toBe(n.handle(which));
      unmount?.();
      unmount = undefined;
    }
  });

  it("open (00:00–09:00, the owner's night): no night control covers an hour label but the one on its own line", async () => {
    const n = await mountStrip([], { night: { ...H24, nightStartMin: 0, nightEndMin: 540 }, view: { pxPerMin: 0.6 } });
    n.view.setNightOpen(true);
    await n.m.untilQuiet();
    n.m.el.scrollTop = 0;
    await n.m.untilQuiet();
    await userEvent.hover(n.m.el.querySelector(".gutter .hour")!);
    const labels = [...n.m.el.querySelectorAll<HTMLElement>(".gutter .hour")];
    const controls: [HTMLElement, number | undefined][] = [
      [n.handle("Night starts"), 0],
      [n.handle("Night ends"), 9],
      [n.collapse()!, 9],
    ];
    const meets = (a: DOMRect, b: DOMRect) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
    for (const [el, own] of controls) {
      for (const label of labels) {
        if (Number(label.style.getPropertyValue("--hour")) === own) continue;
        expect(meets(el.getBoundingClientRect(), label.getBoundingClientRect()), `${el.getAttribute("aria-label")} over ${label.textContent}`).toBe(false);
      }
    }
    expect(n.m.el.querySelector(".night-collapse")).toBeNull();
  });

  it("open, the hours inside the night are dimmed (labels and lines, by --night-hour-opacity); the day's hours are not", async () => {
    pinClock(); // 15:00: the label by the now line gives way to it, and none of these is
    const n = await mountStrip([], { night: { ...H24, nightStartMin: 0, nightEndMin: 540 } });
    n.view.setNightOpen(true);
    await n.m.untilQuiet();
    const label = (h: number) => [...n.m.el.querySelectorAll<HTMLElement>(".gutter .hour")].find((e) => Number(e.style.getPropertyValue("--hour")) === h)!;
    const line = (h: number) => n.m.el.querySelector<HTMLElement>(`[data-hour-lines] [data-hour="${h}"]`)!;
    const dim = getComputedStyle(document.documentElement).getPropertyValue("--night-hour-opacity").trim();
    expect(Number(dim)).toBeGreaterThan(0);
    expect(Number(dim)).toBeLessThan(1);
    for (const h of [1, 4, 8]) {
      expect(label(h).hasAttribute("data-night"), `label ${h}`).toBe(true);
      expect(line(h).hasAttribute("data-night"), `line ${h}`).toBe(true);
      expect(Number(getComputedStyle(label(h)).opacity)).toBeCloseTo(Number(dim), 2);
      expect(Number(getComputedStyle(line(h)).opacity)).toBeCloseTo(Number(dim), 2);
    }
    for (const h of [9, 12, 23]) {
      expect(label(h).hasAttribute("data-night"), `label ${h}`).toBe(false);
      expect(line(h).hasAttribute("data-night"), `line ${h}`).toBe(false);
      expect(getComputedStyle(label(h)).opacity).toBe("1");
    }
    // One line per hour, the layer's own (the columns' gradient is off while a night is shown).
    expect(n.m.el.querySelectorAll("[data-hour-lines] [data-hour]")).toHaveLength(24);
    expect(getComputedStyle(n.m.el.querySelector(".day")!).backgroundImage).toBe("none");
    // Collapsed again: no hour is dimmed.
    n.view.setNightOpen(false);
    await n.m.untilQuiet();
    expect(n.m.el.querySelector(".gutter .hour[data-night], [data-hour-lines] [data-night]")).toBeNull();
  });

  it("open, the handles and the collapse icon show while the pointer is over the gutter, and hide when it leaves", async () => {
    const n = await mountStrip([]);
    n.view.setNightOpen(true);
    await n.m.untilQuiet();
    const shown = () => [n.handle("Night starts"), n.handle("Night ends"), n.collapse()!].map((el) => getComputedStyle(el).opacity);
    // The pointer on a day, away from the gutter.
    await userEvent.hover(n.m.el.querySelector(`.day[data-date="${isoOf(today())}"]`)!);
    await expect.poll(shown).toEqual(["0", "0", "0"]);
    // An hour label clear of the handles.
    const hour = [...n.m.el.querySelectorAll<HTMLElement>(".gutter .hour")].find((e) => e.style.getPropertyValue("--hour") === "10")!;
    await userEvent.hover(hour);
    await expect.poll(shown).toEqual(["1", "1", "1"]);
    await userEvent.hover(n.m.el.querySelector(`.day[data-date="${isoOf(today())}"]`)!);
    await expect.poll(shown).toEqual(["0", "0", "0"]);
  });

  it("opening unfolds the night under a mask that folds away, the strip's top anchored; collapsing settles the strip", async () => {
    const n = await mountStrip([timed("t1", today(), 120, 60)]);
    const top = n.strips()[0]!.getBoundingClientRect().top;
    n.label()!.click();
    await expect.poll(() => n.m.el.querySelector("[data-night-unfold]")).not.toBeNull();
    const mask = n.m.el.querySelector<HTMLElement>("[data-night-unfold]")!;
    expect(n.view.nightOpen).toBe(true);
    // Above the day columns (in the grid's stacking context), under its overlay (the ghost stays above).
    expect(Number(getComputedStyle(mask.parentElement!).zIndex)).toBeGreaterThan(0);
    expect(Number(getComputedStyle(mask.parentElement!).zIndex)).toBeLessThan(Number(getComputedStyle(n.m.el.querySelector("[data-overlay='body']")!).zIndex));
    expect(mask.getAnimations().length).toBeGreaterThan(0);
    await n.m.untilQuiet();
    expect(Math.abs(n.m.el.querySelector("[data-night-wash]")!.getBoundingClientRect().top - top)).toBeLessThanOrEqual(1);
    await expect.poll(() => n.m.el.querySelector("[data-night-unfold]")).toBeNull();
    n.view.setNightOpen(false);
    await n.m.untilQuiet();
    expect(n.strips()[0]!.hasAttribute("data-folding")).toBe(true);
    expect(Math.abs(n.strips()[0]!.getBoundingClientRect().top - top)).toBeLessThanOrEqual(1);
  });

  it("under reduced motion the open and the collapse do not animate", async ({ skip }) => {
    if (server.browser !== "chromium") skip(); // media emulation through CDP; NightReveal's and NightStrip's declaration tests
    await cdp().send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
    try {
      const n = await mountStrip([]);
      n.view.setNightOpen(true);
      await n.m.untilQuiet();
      expect(n.m.el.querySelectorAll("[data-night-unfold]").length === 0 || [...n.m.el.querySelectorAll("[data-night-unfold]")].every((el) => el.getAnimations().length === 0)).toBe(true);
      n.view.setNightOpen(false);
      await n.m.untilQuiet();
      expect(n.strips()[0]!.getAnimations()).toHaveLength(0);
    } finally {
      await cdp().send("Emulation.setEmulatedMedia", { features: [] });
    }
  });

  it("the night is collapsed whenever the calendar mounts, and closes when it stops being hidden", async () => {
    const d = today();
    const engine = indexedEngine([timed("t1", d, 120, 60)]);
    engine.settings.set("s1", settings("s1", "u1", H24));
    const view = reactiveView({ view: "days", days: 3 });
    view.setNightOpen(true); // left open by an earlier calendar
    const m = await mountCalendar(engine, view, { userId: "u1" });
    unmount = m.unmount;
    await m.untilQuiet();
    expect(view.nightOpen).toBe(false);
    expect(m.el.querySelector('[data-task-id="t1"]')).toBeNull();
    view.setNightOpen(true);
    await m.untilQuiet();
    engine.settings.set("s1", settings("s1", "u1", { ...H24, nightHidden: false })); // off, here or from another device
    await expect.poll(() => view.nightOpen).toBe(false);
    engine.settings.set("s1", settings("s1", "u1", H24));
    await m.untilQuiet();
    expect(view.nightOpen).toBe(false);
    expect(m.el.querySelector("[data-night-strip]")).not.toBeNull();
  });

  it("a wrapped night shows two strips with a chip each and the label on the 23:00 strip only", async () => {
    const d = today();
    const n = await mountStrip([timed("t1", d, 120, 60), timed("t2", d, 1400, 20), timed("t3", d, 1390, 10)], {
      night: { ...H24, nightStartMin: 1380, nightEndMin: 420 },
    });
    expect(n.strips().map((s) => s.dataset.piece)).toEqual(["0", "1"]);
    expect(n.chips(d)).toEqual(["1", "2"]);
    const cell = n.label()!.closest<HTMLElement>("[data-piece]")!;
    expect(cell.dataset.piece).toBe("1");
    expect(n.label()!.getAttribute("aria-label")).toBe("Show night hours, 23:00–07:00, 3 items hidden");
  });

  it("the label follows a 12-hour clock", async () => {
    const n = await mountStrip([], { night: { ...NIGHT, timeFormat: TimeFormat.H12 } });
    expect(n.label()!.textContent?.trim()).toBe("☾");
    expect(n.label()!.dataset.tip).toContain("1–7");
    expect(n.label()!.getAttribute("aria-label")).toBe("Show night hours, 1:00 AM–7:00 AM, 0 items hidden");
  });

  it("off: no strip, no chip, no label", async () => {
    const d = today();
    const n = await mountStrip([timed("t1", d, 120, 60)], { night: { ...H24, nightHidden: false } });
    expect(n.strips()).toHaveLength(0);
    expect(n.m.el.querySelector("[data-night-chip]")).toBeNull();
    expect(n.label()).toBeNull();
  });

  it("a failed chunk load is reported, the grid stays placed, and the next mount retries", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.mocked(loadedNight).mockReturnValueOnce(undefined);
    vi.mocked(loadNight).mockRejectedValueOnce(new Error("offline"));
    const n = await mountNight([timed("t1", today(), 120, 60)], { night: H24 });
    await expect.poll(() => warn.mock.calls.length).toBeGreaterThan(0);
    expect(String(warn.mock.calls[0]![0])).toContain("night");
    expect(n.body.classList.contains("night")).toBe(true);
    expect(n.card("t1")).toBeNull();
    expect(n.m.el.querySelector("[data-night-strip]")).toBeNull();
    unmount?.();
    const again = await mountNight([], { night: H24 });
    await expect.poll(() => again.m.el.querySelector("[data-night-strip]")).not.toBeNull();
  });

  it("the chunk not landed yet: a drag resting on the strip still opens the night after the hold (no strip, no fill, no error)", async () => {
    vi.mocked(loadedNight).mockReturnValueOnce(undefined);
    vi.mocked(loadNight).mockReturnValueOnce(new Promise(() => {}));
    const d = today();
    const n = await mountNight([timed("t1", d, 540, 60)]);
    n.m.el.scrollTop = 0;
    await n.m.untilQuiet();
    expect(n.m.el.querySelector("[data-night-strip]")).toBeNull();
    const shut = night(60, 420);
    const from = center(n.card("t1")!);
    // On a stopped clock: on a busy machine the hold ran out before the first look.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    const drag = press(from.x, from.y);
    await drag.to(from.x, from.y + 10);
    await drag.to(from.x, n.body.getBoundingClientRect().top + yAt(shut, 60, n.pxOn(shut)) + STRIP_PX / 2);
    vi.advanceTimersByTime(NIGHT_HOLD_MS - 200);
    expect(n.body.classList.contains("night")).toBe(true);
    vi.advanceTimersByTime(300);
    await frames(2);
    expect(n.body.classList.contains("night")).toBe(false);
    expect(n.view.nightOpen).toBe(true);
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    drag.up();
    await frames(2);
    expect(n.body.classList.contains("night")).toBe(true);
  });
});
