import { flushSync } from "svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CoverSource, ScheduleKind, TaskStatus } from "../../core/pb/todopia/sync/v1/entities_pb";
import { epochDayOfIso } from "../../core/time";
import { fakeEngine, type FakeEngine } from "../../../../test/commands-fixtures";
import { observe } from "../../../../test/reactive.svelte";
import { cover, goal, goalCheckin, list, repeating, task, ts } from "../../../../test/sync-fixtures";
import { createCalendarState, freeLane, goalMarkOf, lookOf, type CalendarHeader, type CalendarState, type VisibilitySource } from "./calendar-state.svelte";

// The calendar's reactive state (spec M3a §6.3, §6.4; ruling P16): per-day deriveds, the header packed from where its
// bars' chain begins (each bar's lane the same wherever the window is, ADR 0075) and again on a change of its bars, the
// minute clock and the zone re-read on `visibilitychange`.

const d = (iso: string) => epochDayOfIso(iso)!;
const allDay = (id: string, from: string, to = from) => task(id, { scheduleKind: ScheduleKind.ALL_DAY, startDate: from, endDate: to });
const WEEK = { from: d("2026-11-16"), to: d("2026-11-22") };

const stops: (() => void)[] = [];
afterEach(() => {
  for (const s of stops.splice(0)) s();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const fakeDoc = (): VisibilitySource & { state: DocumentVisibilityState; fire(): void } => {
  const listeners = new Set<() => void>();
  const doc = {
    state: "visible" as DocumentVisibilityState,
    get visibilityState() {
      return doc.state;
    },
    addEventListener: (_: string, l: () => void) => listeners.add(l),
    removeEventListener: (_: string, l: () => void) => listeners.delete(l),
    fire: () => listeners.forEach((l) => l()),
  };
  return doc as never;
};

function setup(engine: FakeEngine) {
  const cal = createCalendarState(engine);
  stops.push(cal.start(fakeDoc()));
  cal.setWindow(WEEK);
  // A mounted header (the components read it).
  stops.push(observe(() => [cal.header]));
  flushSync();
  return { cal };
}

const lanesOf = (cal: CalendarState) => Object.fromEntries(cal.header.lanes.map((l) => [l.id, l.lane]));

describe("createCalendarState", () => {
  it("memoizes each day's derived items, which follow a task change", () => {
    const engine = fakeEngine({ reactive: true, tasks: [allDay("a", "2026-11-17")] });
    const { cal } = setup(engine);
    const tue = cal.day(d("2026-11-17"));
    const thu = cal.day(d("2026-11-19"));
    expect(cal.day(d("2026-11-17"))).toBe(tue); // memoized
    expect(tue.header.map((h) => h.id)).toEqual(["a"]);
    expect(thu.header).toEqual([]);
    // (Which days re-derive is the store's business: its day buckets track per key, `sync` tests it.)
    engine.tasks.set("a", { ...engine.tasks.get("a")!, status: TaskStatus.DONE });
    flushSync();
    expect(tue.header[0]!.done).toBe(true);
    expect(cal.day(d("2026-11-17"))).toBe(tue);
  });

  it("keeps a day's lists and unchanged items when a change leaves them as they were", () => {
    const timed = (id: string, iso: string, min: number) =>
      task(id, { scheduleKind: ScheduleKind.TIMED, startAt: ts(Date.parse(`${iso}T00:00:00Z`) + min * 60_000), endAt: ts(Date.parse(`${iso}T00:00:00Z`) + (min + 60) * 60_000), tz: "UTC" });
    vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({ timeZone: "UTC" } as Intl.ResolvedDateTimeFormatOptions);
    const engine = fakeEngine({ reactive: true, tasks: [timed("a", "2026-11-17", 60), timed("b", "2026-11-17", 300), timed("c", "2026-11-18", 60), allDay("h", "2026-11-17")] });
    const { cal } = setup(engine);
    const tue = cal.day(d("2026-11-17"));
    const wed = cal.day(d("2026-11-18"));
    let tueGrid = 0;
    let tueHeader = 0;
    let wedGrid = 0;
    stops.push(observe(() => (tueGrid++, tue.grid)), observe(() => (tueHeader++, tue.header)), observe(() => (wedGrid++, wed.grid)));
    flushSync();
    const [grid, header, wedBefore] = [tue.grid, tue.header, wed.grid];
    const [a, b] = [grid.find((i) => i.id === "a")!, grid.find((i) => i.id === "b")!];
    const runs = [tueGrid, tueHeader, wedGrid];
    // `b` moves 3 hours on Tuesday: Wednesday reads Tuesday's tasks too and re-derives, unchanged.
    const moved = engine.tasks.get("b")!;
    engine.tasks.set("b", { ...moved, startAt: ts(Number(moved.startAt!.seconds) * 1000 + 180 * 60_000), endAt: ts(Number(moved.endAt!.seconds) * 1000 + 180 * 60_000) });
    flushSync();
    expect(tue.grid).not.toBe(grid);
    expect(tue.grid.find((i) => i.id === "a")).toBe(a); // unchanged: the same object
    expect(tue.grid.find((i) => i.id === "b")).not.toBe(b);
    expect(tue.grid.find((i) => i.id === "b")!.startMin).toBe(480);
    expect(tue.header).toBe(header);
    expect(wed.grid).toBe(wedBefore);
    expect([tueGrid, tueHeader, wedGrid]).toEqual([runs[0]! + 1, runs[1], runs[2]]);
  });

  it("lists a day's cards by start, then longer first (the reading order's and DayColumn's), kept while unchanged", () => {
    const timed = (id: string, min: number, dur: number) =>
      task(id, { scheduleKind: ScheduleKind.TIMED, startAt: ts(Date.parse("2026-11-17T00:00:00Z") + min * 60_000), endAt: ts(Date.parse("2026-11-17T00:00:00Z") + (min + dur) * 60_000), tz: "UTC" });
    vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({ timeZone: "UTC" } as Intl.ResolvedDateTimeFormatOptions);
    const engine = fakeEngine({ reactive: true, tasks: [timed("late", 900, 60), timed("short", 600, 15), timed("long", 600, 120), timed("first", 300, 30)] });
    const { cal } = setup(engine);
    const tue = cal.day(d("2026-11-17"));
    stops.push(observe(() => tue.cards));
    flushSync();
    expect(tue.cards.map((c) => c.id)).toEqual(["first", "long", "short", "late"]);
    const before = tue.cards;
    engine.tasks.set("late", { ...engine.tasks.get("late")!, title: "renamed" });
    flushSync();
    expect(tue.cards).toBe(before);
  });

  it("keeps every bar's lane wherever the window moves and rests: the header packs from where its bars' chain begins (ADR 0075)", () => {
    const engine = fakeEngine({
      reactive: true,
      tasks: [allDay("x", "2026-11-16", "2026-11-17"), allDay("y", "2026-11-17", "2026-11-18"), allDay("z", "2026-11-18")],
    });
    const { cal } = setup(engine);
    expect(lanesOf(cal)).toEqual({ x: 0, y: 1, z: 0 });
    // The window moves (a scroll) and x leaves at its edge; packed from the window, y (it starts earlier) would go
    // above z. It is packed from the 16th (x crosses into y's start), so nothing moves, at rest too.
    cal.setWindow({ from: d("2026-11-18"), to: d("2026-11-24") });
    flushSync();
    expect(lanesOf(cal)).toEqual({ y: 1, z: 0 });
    cal.rest();
    flushSync();
    expect(lanesOf(cal)).toEqual({ y: 1, z: 0 });
    // The window holds only the bars in it.
    expect([...cal.header.items.keys()].sort()).toEqual(["y", "z"]);
    expect(cal.header.items.get("z")!.from).toBe(d("2026-11-18"));
    // Back (the other way) and at rest again: the same lanes.
    cal.setWindow(WEEK);
    cal.rest();
    flushSync();
    expect(lanesOf(cal)).toEqual({ x: 0, y: 1, z: 0 });
  });

  it("a bar's lane in a window is the one a window that starts before its bars' chain gives, whatever the window (ADR 0075)", () => {
    // Four bars a day over five weeks, every third one three days long: the lanes chain across many days.
    const tasks: ReturnType<typeof allDay>[] = [];
    const iso = (n: number) => new Date(Date.UTC(2026, 10, 1 + n)).toISOString().slice(0, 10);
    for (let n = 0; n < 35; n++) for (let k = 0; k < 4; k++) tasks.push(allDay(`t${n}-${k}`, iso(n), iso(n + ((n + k) % 3 === 0 ? 2 : 0))));
    const engine = fakeEngine({ reactive: true, tasks });
    const { cal } = setup(engine);
    cal.setWindow({ from: d("2026-11-01"), to: d("2026-12-05") });
    flushSync();
    const whole = lanesOf(cal);
    for (let from = d("2026-11-05"); from <= d("2026-11-15"); from++) {
      cal.setWindow({ from, to: from + 20 });
      flushSync();
      for (const [id, lane] of Object.entries(lanesOf(cal))) expect(lane, `${id} from ${from}`).toBe(whole[id]);
    }
  });

  it("repacks the header at once when its bars change in a window at rest: no gap is left (owner 2026-11-18)", () => {
    const engine = fakeEngine({
      reactive: true,
      tasks: [allDay("a", "2026-11-16"), allDay("b", "2026-11-16"), allDay("c", "2026-11-16")],
    });
    const { cal } = setup(engine);
    expect(lanesOf(cal)).toEqual({ a: 0, b: 1, c: 2 });
    // The second bar moves to the next day (a drop): the third closes the gap, the moved one takes
    // the first lane of its new day.
    engine.tasks.set("b", allDay("b", "2026-11-17"));
    flushSync();
    expect(lanesOf(cal)).toEqual({ a: 0, c: 1, b: 0 });
    expect(cal.header.laneCount).toBe(2);
    // A new bar that starts earlier goes where the pack puts it, above the later ones.
    engine.tasks.set("e", allDay("e", "2026-11-15", "2026-11-16"));
    flushSync();
    expect(lanesOf(cal)).toEqual({ e: 0, a: 1, c: 2, b: 0 });
    engine.tasks.delete("a");
    flushSync();
    expect(lanesOf(cal)).toEqual({ e: 0, c: 1, b: 0 });
  });

  it("drops the days the window left after a rest, and keeps the ones in it", async () => {
    const engine = fakeEngine({ reactive: true, tasks: [allDay("a", "2026-11-17")] });
    const { cal } = setup(engine);
    const tue = cal.day(d("2026-11-17"));
    cal.setWindow({ from: d("2026-11-18"), to: d("2026-11-24") });
    cal.rest();
    await Promise.resolve();
    flushSync();
    await new Promise((r) => setTimeout(r, 0));
    expect(cal.day(d("2026-11-17"))).not.toBe(tue);
    const wed = cal.day(d("2026-11-18"));
    cal.rest();
    await new Promise((r) => setTimeout(r, 0));
    expect(cal.day(d("2026-11-18"))).toBe(wed);
  });

  it("keeps the days before the window that its header is packed from, until no bar crosses in from them", async () => {
    const engine = fakeEngine({ reactive: true, tasks: [allDay("a", "2026-11-17"), allDay("y", "2026-11-17", "2026-11-19")] });
    const { cal } = setup(engine);
    const tue = cal.day(d("2026-11-17"));
    // y crosses into the 18th from the 17th: the header reads the 17th.
    cal.setWindow({ from: d("2026-11-18"), to: d("2026-11-24") });
    flushSync();
    cal.rest();
    await new Promise((r) => setTimeout(r, 0));
    expect(cal.day(d("2026-11-17"))).toBe(tue);
    // Nothing crosses into the 20th.
    cal.setWindow({ from: d("2026-11-20"), to: d("2026-11-26") });
    flushSync();
    cal.rest();
    await new Promise((r) => setTimeout(r, 0));
    expect(cal.day(d("2026-11-17"))).not.toBe(tue);
  });

  it("ticks each minute, and on visibilitychange re-reads the clock and the device zone", () => {
    vi.useFakeTimers({ now: Date.parse("2026-11-16T09:59:30Z"), toFake: ["Date", "setTimeout", "clearTimeout"] });
    const resolved = vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions");
    resolved.mockReturnValue({ timeZone: "UTC" } as Intl.ResolvedDateTimeFormatOptions);
    const engine = fakeEngine({ reactive: true });
    const cal = createCalendarState(engine);
    const doc = fakeDoc();
    stops.push(cal.start(doc));
    stops.push(observe(() => [cal.nowMin, cal.today, cal.zone]));
    flushSync();
    expect(cal.zone).toBe("UTC");
    expect(cal.nowMin).toBe(9 * 60 + 59);
    vi.advanceTimersByTime(31_000);
    flushSync();
    expect(cal.nowMin).toBe(10 * 60);
    vi.advanceTimersByTime(60_000);
    flushSync();
    expect(cal.nowMin).toBe(10 * 60 + 1);

    // Back from the background in another zone (09:01 UTC is 10:01 in Berlin).
    resolved.mockReturnValue({ timeZone: "Europe/Berlin" } as Intl.ResolvedDateTimeFormatOptions);
    doc.state = "hidden";
    doc.fire();
    flushSync();
    expect(cal.zone).toBe("UTC");
    doc.state = "visible";
    doc.fire();
    flushSync();
    expect(cal.zone).toBe("Europe/Berlin");
    expect(cal.nowMin).toBe(11 * 60 + 1);
    expect(cal.today).toBe(d("2026-11-16"));
  });
});

describe("createCalendarState: repeating series (M5b)", () => {
  it("each rendered day adds the series' virtual occurrences to its own items; a series change re-derives them and keeps what did not change", () => {
    vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({ timeZone: "UTC" } as Intl.ResolvedDateTimeFormatOptions);
    vi.useFakeTimers({ now: Date.parse("2026-11-16T09:00:00Z"), toFake: ["Date"] });
    const engine = fakeEngine({
      reactive: true,
      tasks: [repeating("s", "FREQ=DAILY", "2026-11-16"), allDay("a", "2026-11-18"), repeating("w", "FREQ=WEEKLY;BYDAY=TH", "2026-11-19")],
    });
    const { cal } = setup(engine);
    const [mon, tue, wed, thu] = ["2026-11-16", "2026-11-17", "2026-11-18", "2026-11-19"].map((x) => cal.day(d(x)));
    let wedRuns = 0;
    stops.push(observe(() => [mon!.header, tue!.header, thu!.header]), observe(() => (wedRuns++, wed!.header)));
    flushSync();
    expect(mon!.header.map((h) => h.id)).toEqual(["s"]);
    expect(wed!.header.map((h) => h.id)).toEqual(["a", "s/2026-11-18"]);
    expect(thu!.header.map((h) => h.id)).toEqual(["w", "s/2026-11-19"]);
    const [tueBefore, wedBefore, thuBefore] = [tue!.header, wed!.header, thu!.header];
    const runs = wedRuns;
    // Tuesday's occurrence is skipped: only Tuesday's list changes.
    engine.tasks.set("s", { ...engine.tasks.get("s")!, exdates: ["2026-11-17"] });
    flushSync();
    expect(tue!.header).not.toBe(tueBefore);
    expect(tue!.header).toEqual([]);
    expect(wed!.header).toBe(wedBefore);
    expect(thu!.header).toBe(thuBefore);
    expect(wedRuns).toBe(runs);
    // The rule is cleared: no occurrence is left; the day's own items keep their objects.
    const a = wed!.header[0];
    engine.tasks.set("s", { ...engine.tasks.get("s")!, rrule: "", exdates: [] });
    flushSync();
    expect(wed!.header.map((h) => h.id)).toEqual(["a"]);
    expect(wed!.header[0]).toBe(a);
    expect(thu!.header.map((h) => h.id)).toEqual(["w"]);
  });

  it("no virtual occurrence before today (C1), and the next day's appear when the clock reaches it, not every minute", () => {
    vi.useFakeTimers({ now: Date.parse("2026-11-18T23:58:30Z"), toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({ timeZone: "UTC" } as Intl.ResolvedDateTimeFormatOptions);
    // Overdue since Monday: the current occurrence stays on Monday; nothing on Tue (past), from Wed (today) on.
    const engine = fakeEngine({ reactive: true, tasks: [repeating("s", "FREQ=DAILY", "2026-11-16")] });
    const { cal } = setup(engine);
    const [tue, wed, thu] = ["2026-11-17", "2026-11-18", "2026-11-19"].map((x) => cal.day(d(x)));
    let thuRuns = 0;
    stops.push(observe(() => [tue!.header, wed!.header]), observe(() => (thuRuns++, thu!.header)));
    flushSync();
    expect(cal.day(d("2026-11-16")).header.map((h) => h.id)).toEqual(["s"]);
    expect(tue!.header).toEqual([]);
    expect(wed!.header.map((h) => h.id)).toEqual(["s/2026-11-18"]);
    const runs = thuRuns;
    vi.advanceTimersByTime(60_000); // 23:59: the same day, no day re-derives
    flushSync();
    expect(thuRuns).toBe(runs);
    vi.advanceTimersByTime(60_000); // midnight: Wednesday is past now
    flushSync();
    expect(wed!.header).toEqual([]);
    expect(thu!.header.map((h) => h.id)).toEqual(["s/2026-11-19"]);
  });
});

describe("lookOf goal", () => {
  it("carries a live goal's id, title, hue, compact target and progress; none for no link, a trashed or a missing goal", () => {
    const engine = fakeEngine({
      reactive: true,
      goals: [goal("g", { title: "Subs", color: "green", targetValue: 50000, prefix: "$" }), goal("gt", { deletedAt: ts(5), trashBatchId: "x" })],
      goalCheckins: [goalCheckin("c", "g", { value: 25000 })],
      tasks: [task("a", { goalId: "g" }), task("b"), task("c", { goalId: "gt" }), task("d", { goalId: "nope" })],
    });
    expect(goalMarkOf(engine, "a")).toEqual({ id: "g", title: "Subs", hue: "green", target: "$50k", progress: 0.5 });
    for (const id of ["b", "c", "d"]) expect(goalMarkOf(engine, id)).toBeUndefined();
    engine.checkins.set("c2", goalCheckin("c2", "g", { date: "2026-12-11", value: 50000 }));
    expect(goalMarkOf(engine, "a")?.progress).toBe(1);
  });
});

describe("lookOf", () => {
  it("is the task's title and its list's hue; an empty title is named, a list without a colour is neutral", () => {
    const engine = fakeEngine({
      reactive: true,
      lists: [list("work", { color: "green" }), list("inbox", { color: "" })],
      tasks: [task("a", { title: "Call", listId: "work" }), task("b", { title: "  ", listId: "inbox" })],
    });
    expect(lookOf(engine, "a")).toEqual({ title: "Call", hue: "green", repeats: false });
    expect(lookOf(engine, "b")).toEqual({ title: "Untitled task", hue: "neutral", repeats: false });
    engine.lists.set("work", list("work", { color: "teal" }));
    expect(lookOf(engine, "a").hue).toBe("neutral");
  });

  it("carries the priority's tone (the checkbox's border): High red, Medium amber, Low blue, None none", () => {
    const engine = fakeEngine({
      reactive: true,
      tasks: [task("h", { priority: 3 }), task("m", { priority: 2 }), task("l", { priority: 1 }), task("n", { priority: 0 })],
    });
    expect(["h", "m", "l", "n"].map((id) => lookOf(engine, id).tone)).toEqual(["red", "amber", "blue", undefined]);
    engine.tasks.set("n", task("n", { priority: 3 }));
    expect(lookOf(engine, "n").tone).toBe("red");
  });

  it("repeats for a live series only, not for a done one or a plain task", () => {
    const engine = fakeEngine({
      reactive: true,
      tasks: [repeating("s", "FREQ=DAILY", "2026-11-16"), repeating("done", "FREQ=DAILY", "2026-11-16", { status: TaskStatus.DONE }), allDay("p", "2026-11-16")],
    });
    expect(lookOf(engine, "s").repeats).toBe(true);
    expect(lookOf(engine, "done").repeats).toBe(false);
    expect(lookOf(engine, "p").repeats).toBe(false);
  });

  it("cover is the task's own photo, else its list's (re-read when the task moves), nothing for NONE", () => {
    const engine = fakeEngine({
      reactive: true,
      lists: [list("a", { cover: cover({ photoId: "pa" }) }), list("b", { cover: cover({ photoId: "pb" }) }), list("c")],
      tasks: [task("inherits", { listId: "a" }), task("own", { listId: "a", cover: cover({ photoId: "own" }) }), task("none", { listId: "a", cover: cover({ source: CoverSource.NONE }) })],
    });
    expect(lookOf(engine, "inherits").cover?.photoId).toBe("pa");
    engine.tasks.set("inherits", task("inherits", { listId: "b" }));
    expect(lookOf(engine, "inherits").cover?.photoId).toBe("pb");
    engine.tasks.set("inherits", task("inherits", { listId: "c" }));
    expect(lookOf(engine, "inherits").cover).toBeUndefined();
    expect(lookOf(engine, "own").cover?.photoId).toBe("own");
    expect(lookOf(engine, "none").cover).toBeUndefined();
  });

  it("returns clean display text for a task whose title contains markdown links", () => {
    const engine = fakeEngine({
      reactive: true,
      tasks: [task("m", { title: "[Millco — Partner\\. Remote](https://bymillco.com/)" })],
    });
    expect(lookOf(engine, "m").title).toBe("Millco — Partner. Remote");
  });
});

describe("freeLane: where a new bar lands (the create ghost's and the draft's lane)", () => {
  /** A header of bars `[id, lane, from, to]` (epoch days). */
  const header = (bars: [string, number, number, number][]): CalendarHeader => ({
    range: { from: 0, to: 30 },
    lanes: bars.map(([id, lane, from, to]) => ({ id, lane, startCol: from, span: to - from + 1 })),
    laneCount: Math.max(0, ...bars.map(([, lane]) => lane + 1)),
    items: new Map(bars.map(([id, , from, to]) => [id, { id, task: id, from, to, done: false, wontDo: false }])),
  });

  it("is lane 0 on an empty header", () => {
    expect(freeLane(header([]), 5, 7)).toBe(0);
  });
  it("is the lowest lane no bar takes over any of the days", () => {
    const h = header([["a", 0, 5, 5], ["b", 1, 6, 8], ["c", 2, 2, 3]]);
    expect(freeLane(h, 5, 5)).toBe(1);
    expect(freeLane(h, 5, 6)).toBe(2); // a in 0 on day 5, b in 1 on day 6
    expect(freeLane(h, 9, 10)).toBe(0);
    expect(freeLane(h, 3, 6)).toBe(3);
  });
  it("fills a gap below a taken lane", () => {
    expect(freeLane(header([["a", 0, 1, 9], ["b", 2, 1, 9]]), 4, 4)).toBe(1);
  });
});
