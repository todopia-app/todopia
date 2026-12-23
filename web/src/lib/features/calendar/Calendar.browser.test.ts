import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../ui/tokens.css";
import { ScheduleKind, TaskStatus } from "../../core/pb/todopia/sync/v1/entities_pb";
import { page, userEvent } from "vitest/browser";
import { createRawSnippet } from "svelte";
import { atWallTime, dateOfEpochDay, formatMonthSpan, formatTime, localeWeekStart } from "../../core/time";
import { weekStartDay } from "../../model/ribbon";
import { sameSchedule, scheduleOf } from "../../model/schedule";
import { celebrate, COMPLETE_MS, onDayClosed } from "../../ui";
import { HEIGHT, WIDTH, ZONE, indexedEngine, isoOf, mountCalendar, reactiveView, timed, today } from "../../../../test/calendar-harness";
import { list, settings, task } from "../../../../test/sync-fixtures";
import { inkOffset } from "../../../../test/ink";
import { loadDraft } from "./draft-chunk";

let unmount: (() => void) | undefined;
beforeEach(async () => {
  await loadDraft();
});
afterEach(() => {
  unmount?.();
  unmount = undefined;
});

describe("Calendar", () => {
  it("today's digits sit in the middle of its mark in a serif with a tall ascent (Paper's Literata; Paper round 2)", async () => {
    await import("../../ui/themes/paper.css");
    document.documentElement.dataset.theme = "paper";
    document.body.style.fontFamily = "var(--font-sans)";
    try {
      const m = await mountCalendar(indexedEngine([]), reactiveView({ view: "day" }));
      unmount = m.unmount;
      await m.untilQuiet();
      await document.fonts.load('20px "Literata Variable"');
      const mark = m.el.querySelector<HTMLElement>(".date-cell.today .day-num")!;
      expect(getComputedStyle(document.body).fontFamily).toContain("Literata Variable");
      expect(Math.abs(inkOffset(mark, mark.querySelector<HTMLElement>(".digits")!))).toBeLessThan(0.75);
    } finally {
      document.documentElement.removeAttribute("data-theme");
      document.body.style.removeProperty("font-family");
    }
  });

  it("switching to Week aligns the left day to its week start; Day and N days keep the left day", async () => {
    const now = today();
    const view = reactiveView({ view: "day" });
    const m = await mountCalendar(indexedEngine([]), view);
    unmount = m.unmount;
    // Under load a scroll may start after a quiet spell: wait for the day itself (make check, 2026-11-30).
    await expect.poll(() => m.leftDate()).toBe(isoOf(now));
    await m.untilQuiet();

    // A day that is not a week start: three days after this week's.
    const mid = weekStartDay(now, localeWeekStart()) + 3;
    view.scrollTo({ by: mid - now });
    // Under load a scroll may start after a quiet spell: wait for the day itself (make check, 2026-11-30).
    await expect.poll(() => m.leftDate()).toBe(isoOf(mid));
    await m.untilQuiet();
    view.setView("days");
    // Under load a scroll may start after a quiet spell: wait for the day itself (make check, 2026-11-30).
    await expect.poll(() => m.leftDate()).toBe(isoOf(mid));
    await m.untilQuiet();
    view.setView("week");
    // Under load a scroll may start after a quiet spell: wait for the day itself (make check, 2026-11-30).
    await expect.poll(() => m.leftDate()).toBe(isoOf(mid - 3));
    await m.untilQuiet();
    // The toolbar names the months of the visible week.
    expect(document.querySelector(".calendar .month")!.textContent).toBe(formatMonthSpan(mid - 3, mid + 3));
  });

  it("the view switch is one button naming the view; its menu checks the view and N (UX polish 4)", async () => {
    const view = reactiveView({ view: "week", days: 14 });
    const m = await mountCalendar(indexedEngine([]), view);
    unmount = m.unmount;
    const button = () => document.querySelector<HTMLButtonElement>(".calendar .view-switch")!;
    expect(document.querySelector('.calendar [role="radiogroup"]')).toBeNull();
    expect(button().textContent).toBe("Week");
    expect(button().getAttribute("aria-label")).toBe("Calendar view: Week");
    expect(button().getAttribute("aria-haspopup")).toBe("menu");
    view.setView("days");
    await m.untilQuiet();
    expect(button().textContent).toBe("14 days");
    view.setView("day");
    await m.untilQuiet();
    expect(button().textContent).toBe("Day");
    button().click();
    await expect.poll(() => button().getAttribute("aria-expanded")).toBe("true");
    const checked = () => [...document.querySelectorAll('[role="menuitemradio"][aria-checked="true"]')].map((e) => e.textContent);
    await expect.poll(() => checked().length).toBe(1);
    expect(checked()[0]).toContain("Day view");
    expect(document.querySelectorAll('[role="menuitemradio"]')).toHaveLength(2 + 13);
  });

  it("bars past the shown lanes scroll in the all-day lanes (a fade while more are below); a wheel there scrolls them, not the ribbon; the toggle fits them and collapses", async () => {
    // The bars sit on the shown week's fourth day, not on today: the lanes count only the bars on the
    // days on screen, and the swipe below moves the week two days on, which would take today's
    // bars off screen when today is the week's first or second day.
    const day = weekStartDay(today(), localeWeekStart()) + 3;
    const allDay = (id: string) => task(id, { title: id, scheduleKind: ScheduleKind.ALL_DAY, startDate: isoOf(day), endDate: isoOf(day) });
    const view = reactiveView({ view: "week" });
    const m = await mountCalendar(indexedEngine([allDay("One"), allDay("Two"), allDay("Three"), allDay("Four"), timed("t1", day, 600, 60)]), view);
    unmount = m.unmount;
    await m.untilQuiet();
    const lanes = m.el.querySelector<HTMLElement>("[data-header-box]")!;
    const fade = () => m.el.querySelector(".header .fade");
    const bar = (title: string) => [...m.el.querySelectorAll<HTMLElement>(".bar")].find((b) => b.querySelector(".title")?.textContent === title)!;
    // Every bar is rendered; two lanes show, the lanes box scrolls the other two.
    expect(m.el.querySelectorAll(".bar")).toHaveLength(4);
    expect(m.el.querySelector(".date-cell button:not(.date-label)")).toBeNull(); // no "+N"
    expect(lanes.classList.contains("scrolls")).toBe(true);
    expect(getComputedStyle(lanes).overflowY).toBe("auto");
    expect(lanes.clientHeight).toBe(2 * 28 + 4);
    expect(lanes.scrollHeight).toBe(4 * 28 + 4);
    expect(fade()).not.toBeNull();

    // A real wheel over a bar scrolls the lanes; the ribbon gets no scroll event (so no rest, no re-anchoring).
    // Counted when the ribbon moved: a late scroll event at the same offset under load is no rest and no re-anchoring.
    let ribbonScrolls = 0;
    const count = () => {
      if (m.el.scrollLeft !== left || m.el.scrollTop !== top) ribbonScrolls++;
    };
    const left = m.el.scrollLeft;
    const top = m.el.scrollTop;
    m.el.addEventListener("scroll", count);
    await userEvent.wheel(bar("One"), { delta: { y: 30 } });
    await expect.poll(() => lanes.scrollTop).toBeGreaterThan(0);
    await m.untilQuiet();
    expect(ribbonScrolls).toBe(0);
    expect([m.el.scrollLeft, m.el.scrollTop]).toEqual([left, top]);
    // At the bottom the fade goes.
    lanes.scrollTop = 1000;
    await expect.poll(() => lanes.scrollTop).toBe(56);
    await expect.poll(fade).toBeNull();
    expect(ribbonScrolls).toBe(0);

    // A horizontal swipe over the lanes (over Two, in the last lane: by id the lanes are Four, One,
    // Three, Two) still moves the ribbon (and it settles on a day edge).
    await userEvent.wheel(bar("Two"), { delta: { x: Math.round(2.2 * (lanes.clientWidth / 21)) } });
    await m.untilQuiet();
    m.el.removeEventListener("scroll", count);
    expect(m.el.scrollLeft).not.toBe(left);
    expect(m.leftDate()).toBeDefined();
    expect(lanes.scrollTop).toBe(56);

    // The toggle ("+2": two bars below the set height) fits every lane and a free one (no scroll, no
    // fade), and collapses back to the set height.
    const toggle = m.el.querySelector<HTMLButtonElement>(".all-day .toggle")!;
    expect(toggle.textContent?.trim()).toBe("+2");
    expect(toggle.getAttribute("aria-label")).toBe("Expand all-day lane: 2 more");
    toggle.click();
    await expect.poll(() => lanes.clientHeight).toBe(5 * 28 + 4);
    expect(view.headerExpanded).toBe(true);
    expect(m.el.querySelector(".all-day .all-day-label")).toBeNull();
    expect(lanes.classList.contains("scrolls")).toBe(false);
    expect(fade()).toBeNull();
    m.el.querySelector<HTMLButtonElement>(".all-day .toggle")!.click();
    await expect.poll(() => lanes.clientHeight).toBe(2 * 28 + 4);
    expect(lanes.classList.contains("scrolls")).toBe(true);
    expect(fade()).not.toBeNull();
    expect(m.el.querySelectorAll(".card")).toHaveLength(1);
  });

  it("the corner's disclosure is the toggle when collapsing hides bars: bottom-aligned with the last visible lane, right-aligned with the hour labels, at every height; a real click expands it", async () => {
    const now = today();
    const allDay = (id: string) => task(id, { title: id, scheduleKind: ScheduleKind.ALL_DAY, startDate: isoOf(now), endDate: isoOf(now) });
    const view = reactiveView({ view: "week", headerLanes: 1 });
    const m = await mountCalendar(indexedEngine([allDay("One"), allDay("Two"), allDay("Three")]), view);
    unmount = m.unmount;
    await m.untilQuiet();
    const corner = m.el.querySelector<HTMLElement>(".corner-header")!.getBoundingClientRect();
    const toggle = m.el.querySelector<HTMLButtonElement>(".all-day .toggle")!;
    const r = toggle.getBoundingClientRect();
    const labelRight = () => m.el.querySelector<HTMLElement>(".all-day")!.getBoundingClientRect().right - 8; // its padding: the hour labels' right edge
    const hour = m.el.querySelector<HTMLElement>(".hour")!.getBoundingClientRect();
    expect(corner.height).toBe(28 + 4);
    // The compact "+N" label and its chevron are the button; it fits the gutter (no overflow to the left) and its
    // content ends where the hour labels end.
    expect(toggle.querySelector(".all-day-label")?.textContent).toBe("+2");
    expect(toggle.querySelector("svg")).not.toBeNull();
    expect(r.left).toBeGreaterThanOrEqual(corner.left);
    expect(Math.abs(r.right - 4 - hour.right)).toBeLessThanOrEqual(1);
    expect(Math.abs(labelRight() - hour.right)).toBeLessThanOrEqual(1);
    // Inside the corner, bottom-aligned with the last visible lane and clear of the border's resize zone.
    expect(r.top).toBeGreaterThanOrEqual(corner.top);
    expect(r.bottom).toBeLessThanOrEqual(corner.bottom - 3);
    expect(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest("button")).toBe(toggle);
    // A focus (Tab, or the reveal before a real click) leaves the ribbon where it is: the sticky corner is not
    // inside a scroll padding to scroll into view (WebKit scrolled days left, and on a late weekday today's bars
    // and the toggle with them left the view).
    const scroller = toggle.closest<HTMLElement>(".ribbon")!;
    const left = scroller.scrollLeft;
    toggle.focus();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(scroller.scrollLeft).toBe(left);
    toggle.blur();
    await userEvent.click(toggle);
    await expect.poll(() => view.headerExpanded).toBe(true);
    await expect.poll(() => m.el.querySelector<HTMLElement>("[data-header-box]")!.clientHeight).toBe(4 * 28 + 4); // three lanes and a free one
    // Taller, it stays bottom-aligned with the last visible lane at the same offset from the bottom and right edges.
    const corner3 = m.el.querySelector<HTMLElement>(".corner-header")!.getBoundingClientRect();
    const r3 = m.el.querySelector<HTMLElement>('button[aria-label="Collapse all-day lane"]')!.getBoundingClientRect();
    expect(corner3.bottom - r3.bottom).toBe(corner.bottom - r.bottom);
    expect(r3.bottom).toBeLessThanOrEqual(corner3.bottom - 3);
    expect(r3.right).toBe(r.right);
  });

  it("the grid lines are the quiet ones until stronger_grid is on: the ribbon carries data-grid=strong and both line variables change", async () => {
    const view = reactiveView({ view: "week" });
    const engine = indexedEngine([timed("t1", today(), 600, 60)]);
    const m = await mountCalendar(engine, view, { userId: "u1" });
    unmount = m.unmount;
    await m.untilQuiet();
    const ribbon = m.el; // the harness' `el` is the `.ribbon` scroller
    const line = (name: string) => getComputedStyle(ribbon).getPropertyValue(name).trim();
    const quiet = { grid: line("--grid-line"), header: line("--header-line") };
    expect(ribbon.dataset.grid).toBeUndefined();
    engine.settings.set("s1", settings("s1", "u1", { strongerGrid: true }));
    await m.untilQuiet();
    expect(ribbon.dataset.grid).toBe("strong");
    expect(line("--grid-line")).not.toBe(quiet.grid);
    expect(line("--header-line")).not.toBe(quiet.header);
    engine.settings.set("s1", settings("s1", "u1", { strongerGrid: false }));
    await m.untilQuiet();
    expect(ribbon.dataset.grid).toBeUndefined();
    expect(line("--grid-line")).toBe(quiet.grid);
  });

  it("a card stands evenly in its cell: the same gap to the lines on all four sides, and an all-day bar's ends on the card's", async () => {
    const d = today();
    const allDay = task("a1", { title: "a1", scheduleKind: ScheduleKind.ALL_DAY, startDate: isoOf(d), endDate: isoOf(d) });
    const m = await mountCalendar(indexedEngine([timed("t1", d, 600, 60), allDay]), reactiveView({ view: "day" }));
    unmount = m.unmount;
    await m.untilQuiet();
    const column = m.el.querySelector<HTMLElement>(`.column[data-day="${d}"]`)!;
    const line = parseFloat(getComputedStyle(column).borderLeftWidth); // an hour's line is as thick as a day's
    const cell = column.getBoundingClientRect();
    const px = cell.height / 1440;
    const card = column.querySelector("[data-task-item]")!.getBoundingClientRect();
    const gaps = [card.left - cell.left - line, cell.right - card.right, card.top - cell.top - 600 * px - line, cell.top + 660 * px - card.bottom];
    for (const gap of gaps) {
      expect(gap).toBeGreaterThan(0);
      expect(Math.abs(gap - gaps[0]!)).toBeLessThanOrEqual(0.5); // an edge is stored on a device pixel
    }
    const bar = m.el.querySelector("[data-header-box] [data-task-item]")!.getBoundingClientRect();
    expect(Math.abs(bar.left - card.left)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(bar.right - card.right)).toBeLessThanOrEqual(0.5);
  });

  it("today's line runs on across the other days, faded out while today is off screen: one element at its height, under the cards, never catching the pointer", async () => {
    const m = await mountCalendar(indexedEngine([]), reactiveView({ view: "week" }));
    unmount = m.unmount;
    await m.untilQuiet();
    const week = () => [...m.el.querySelectorAll<HTMLElement>(".now.week")];
    expect(week()).toHaveLength(1);
    const wide = week()[0]!.getBoundingClientRect();
    const own = m.el.querySelector(".day .now.line")!.getBoundingClientRect();
    expect(Math.abs(wide.top - own.top)).toBeLessThanOrEqual(0.5);
    const view = m.el.getBoundingClientRect();
    expect(wide.left).toBeLessThan(view.left + view.width / 2);
    expect(wide.right).toBeGreaterThanOrEqual(view.right);
    expect(getComputedStyle(week()[0]!).pointerEvents).toBe("none");
    // Before the day columns in the DOM and on no layer of its own: every card lies over it.
    expect(week()[0]!.compareDocumentPosition(m.el.querySelector(".column")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(getComputedStyle(week()[0]!).zIndex).toBe("auto");
    const opacity = () => Number(getComputedStyle(week()[0]!).opacity);
    expect(opacity()).toBe(1);
    m.commands.run("calendar.next");
    await expect.poll(opacity).toBe(0);
    m.commands.run("calendar.today");
    await expect.poll(opacity).toBe(1);
  });

  it("the current time and the hour it hides cross-fade as today leaves the screen and comes back: neither is taken out of the gutter", async () => {
    vi.useFakeTimers({ now: atWallTime(dateOfEpochDay(today()), 605, ZONE).epochMilliseconds, toFake: ["Date"], shouldAdvanceTime: true });
    const m = await mountCalendar(indexedEngine([]), reactiveView({ view: "day" }));
    unmount = () => (vi.useRealTimers(), m.unmount());
    await m.untilQuiet();
    const label = m.el.querySelector<HTMLElement>(".gutter .now.label")!;
    const ten = [...m.el.querySelectorAll<HTMLElement>(".gutter .hour")].find((h) => h.style.getPropertyValue("--hour") === "10")!;
    const shown = () => [label, ten].map((el) => Number(getComputedStyle(el).opacity));
    await expect.poll(shown).toEqual([1, 0]);
    // Each frame of the way out: the hour only comes once the time is nearly gone, so the two never lie over each other.
    let between = 0;
    let overlap = 0;
    let on = true;
    const watch = () => {
      const [l, h] = shown() as [number, number];
      if ((l > 0 && l < 1) || (h > 0 && h < 1)) between++;
      overlap = Math.max(overlap, Math.min(l, h));
      if (on) requestAnimationFrame(watch);
    };
    watch();
    m.commands.run("calendar.next");
    await expect.poll(shown).toEqual([0, 1]);
    m.commands.run("calendar.today");
    await expect.poll(shown).toEqual([1, 0]);
    on = false;
    expect(between).toBeGreaterThan(0);
    expect(overlap).toBeLessThan(0.5);
    expect([label.isConnected, ten.isConnected]).toEqual([true, true]);
  });

  it("the line's dot is whole when today is the first day on screen: the gutter, which lies over the columns, draws it at the same place", async () => {
    const view = reactiveView({ view: "day" });
    const m = await mountCalendar(indexedEngine([]), view);
    unmount = m.unmount;
    await m.untilQuiet();
    const edge = () => m.el.querySelector<HTMLElement>(".gutter .now.edge");
    const dot = edge()!.getBoundingClientRect();
    const line = m.el.querySelector(".day .now.line")!.getBoundingClientRect();
    expect(Math.abs((dot.top + dot.bottom) / 2 - (line.top + line.bottom) / 2)).toBeLessThanOrEqual(1);
    expect(dot.left).toBeLessThan(line.left);
    expect(dot.right).toBeGreaterThan(line.left);
    m.commands.run("calendar.next");
    await expect.poll(edge).toBeNull();
  });

  it("with nothing hidden the corner shows no all-day label or toggle; Saturday and Sunday carry the weekend wash while highlight_weekends is on (off by default); today's column has none", async () => {
    const view = reactiveView({ view: "week" });
    const engine = indexedEngine([timed("t1", today(), 600, 60)]);
    const m = await mountCalendar(engine, view, { userId: "u1" });
    unmount = m.unmount;
    await m.untilQuiet();
    expect(m.el.querySelector(".all-day .toggle")).toBeNull();
    expect(m.el.querySelector(".all-day .all-day-label")).toBeNull();
    const days = () => [...m.el.querySelectorAll<HTMLElement>(".day[data-date]")];
    const isWeekend = (d: HTMLElement) => [0, 6].includes(new Date(`${d.dataset.date}T12:00:00Z`).getUTCDay());
    // No row yet (and a row with it off): no wash anywhere, today's column included.
    for (const d of days()) {
      expect(d.classList.contains("weekend")).toBe(false);
      expect(getComputedStyle(d).backgroundColor).toBe("rgba(0, 0, 0, 0)");
    }
    expect(m.el.querySelector(".date-cell.weekend")).toBeNull();
    engine.settings.set("s1", settings("s1", "u1", { highlightWeekends: true }));
    await m.untilQuiet();
    for (const d of days()) {
      expect(d.classList.contains("weekend")).toBe(isWeekend(d));
      if (!isWeekend(d)) expect(getComputedStyle(d).backgroundColor).toBe("rgba(0, 0, 0, 0)");
    }
    expect(m.el.querySelectorAll(".date-cell.weekend").length).toBeGreaterThan(0);
    // The hour labels (owner 2026-11-30): on a 12-hour clock AM / PM only at noon, the rest bare figures; a 24-hour
    // clock shows two figures, no ":00" (owner 2026-11-30).
    const labels = [...m.el.querySelectorAll(".hour")].map((e) => e.textContent);
    expect(labels).toHaveLength(23);
    expect(labels.some((l) => l?.includes(":"))).toBe(false);
    if (labels[11] === "12") expect([labels[0], labels[12]]).toEqual(["01", "13"]);
    else {
      expect(labels[0]).toBe("1");
      expect(labels[11]).toBe("12PM");
      expect(m.el.querySelectorAll(".hour .period")).toHaveLength(1);
    }
  });

  it("a day's date cell rings its progress; the last task done closes it with one pop; a day that mounts closed does not pop; a day without tasks has none", async () => {
    const now = today();
    const view = reactiveView({ view: "week" });
    const allDay = (id: string, day: number, done = false) =>
      task(id, { title: id, scheduleKind: ScheduleKind.ALL_DAY, startDate: isoOf(day), endDate: isoOf(day), status: done ? TaskStatus.DONE : TaskStatus.TODO });
    const engine = indexedEngine([timed("a", now, 600, 60), allDay("b", now, true), allDay("c", now + 1, true)]);
    const m = await mountCalendar(engine, view);
    unmount = m.unmount;
    await m.untilQuiet();
    const ring = (day: number) => m.el.querySelector<HTMLElement>(`.date-cell[data-date="${isoOf(day)}"] .day-progress`);
    expect(ring(now)?.getAttribute("aria-label")).toBe("1 of 2 tasks done");
    expect(ring(now)?.classList.contains("closed")).toBe(false);
    // Mounted closed: the check, no pop.
    expect(ring(now + 1)?.classList.contains("closed")).toBe(true);
    expect(ring(now + 1)?.classList.contains("popping")).toBe(false);
    const empty = [...Array(7).keys()].map((i) => now - 3 + i).find((d) => d !== now && d !== now + 1 && m.el.querySelector(`.date-cell[data-date="${isoOf(d)}"]`));
    expect(ring(empty!)).toBeNull();
    // The last task done: closed, and it pops once, telling the app (`ui` `dayClosed`, the fanfare's cue) once.
    const closings = vi.fn();
    const off = onDayClosed(closings);
    expect(closings).not.toHaveBeenCalled();
    engine.tasks.set("a", { ...engine.tasks.get("a")!, status: TaskStatus.DONE });
    await expect.poll(() => ring(now)?.classList.contains("closed")).toBe(true);
    expect(ring(now)!.classList.contains("popping")).toBe(true);
    expect(closings).toHaveBeenCalledTimes(1);
    off();
    expect(ring(now)!.getAttribute("aria-label")).toBe("2 of 2 tasks done");
    await expect.poll(() => ring(now)!.classList.contains("popping"), { timeout: 2000 }).toBe(false);
    // Turned off (⌘K "Hide day progress"): no ring anywhere; on again, they are back.
    view.toggleDayProgress();
    await expect.poll(() => m.el.querySelectorAll(".day-progress").length).toBe(0);
    view.toggleDayProgress();
    await expect.poll(() => ring(now)).not.toBeNull();
  });

  it("a won't-do task counts in neither number of the day's ring: 2 done + 1 won't do is a closed 2 of 2; a day whose only task is won't do has no ring (Won't do 2026-11-22)", async () => {
    const now = today();
    const allDay = (id: string, day: number, status: TaskStatus) => task(id, { title: id, scheduleKind: ScheduleKind.ALL_DAY, startDate: isoOf(day), endDate: isoOf(day), status });
    const engine = indexedEngine([
      timed("a", now, 600, 60, { status: TaskStatus.DONE }),
      allDay("b", now, TaskStatus.DONE),
      timed("c", now, 720, 60, { status: TaskStatus.WONT_DO }),
      allDay("d", now + 1, TaskStatus.WONT_DO),
    ]);
    const m = await mountCalendar(engine, reactiveView({ view: "week" }));
    unmount = m.unmount;
    await m.untilQuiet();
    const ring = (day: number) => m.el.querySelector<HTMLElement>(`.date-cell[data-date="${isoOf(day)}"] .day-progress`);
    await expect.poll(() => ring(now)?.getAttribute("aria-label")).toBe("2 of 2 tasks done");
    expect(ring(now)!.classList.contains("closed")).toBe(true);
    expect(m.el.querySelector(`[data-key="d"]`)).not.toBeNull(); // the bar is on its day
    expect(ring(now + 1)).toBeNull();
  });

  it("with day progress on today only (UX polish 3), another day's ring hides until the day closes, and then pops", async () => {
    const now = today();
    const view = reactiveView({ view: "week" });
    const allDay = (id: string, day: number, done = false) =>
      task(id, { title: id, scheduleKind: ScheduleKind.ALL_DAY, startDate: isoOf(day), endDate: isoOf(day), status: done ? TaskStatus.DONE : TaskStatus.TODO });
    const engine = indexedEngine([allDay("a", now), allDay("b", now + 1), allDay("c", now + 1, true)]);
    const m = await mountCalendar(engine, view, { userId: "u1" });
    unmount = m.unmount;
    await m.untilQuiet();
    const ring = (day: number) => m.el.querySelector<HTMLElement>(`.date-cell[data-date="${isoOf(day)}"] .day-progress`);
    // Every day by default: tomorrow's partial ring shows.
    expect(ring(now + 1)?.classList.contains("quiet")).toBe(false);
    engine.settings.set("s1", settings("s1", "u1", { dayProgressTodayOnly: true }));
    await expect.poll(() => ring(now + 1)?.classList.contains("quiet")).toBe(true);
    expect(getComputedStyle(ring(now + 1)!).visibility).toBe("hidden");
    // Today at 0 of 1: hidden too, as any empty ring (UX polish 4); its first done task shows it.
    expect(ring(now)?.classList.contains("quiet")).toBe(true);
    expect(getComputedStyle(ring(now)!).visibility).toBe("hidden");
    // Tomorrow closed: its check shows and pops.
    engine.tasks.set("b", { ...engine.tasks.get("b")!, status: TaskStatus.DONE });
    await expect.poll(() => ring(now + 1)?.classList.contains("closed")).toBe(true);
    expect(ring(now + 1)!.classList.contains("quiet")).toBe(false);
    expect(ring(now + 1)!.classList.contains("popping")).toBe(true);
  });

  it("a card whose task has subtasks shows their ring in its top right corner while celebrations are on (UX polish 2); closing it pops", async () => {
    const now = today();
    const view = reactiveView({ view: "week" });
    const engine = indexedEngine([
      timed("p", now, 600, 120, { title: "Parent" }),
      task("k1", { title: "One", parentTaskId: "p", status: TaskStatus.DONE }),
      task("k2", { title: "Two", parentTaskId: "p" }),
      timed("q", now, 900, 60, { title: "Plain" }),
    ]);
    const m = await mountCalendar(engine, view, { userId: "u1" });
    unmount = m.unmount;
    await m.untilQuiet();
    const ringOf = (title: string) =>
      m.el.querySelector(`[data-task-open][aria-label^="${title},"]`)?.closest(".card")?.querySelector<HTMLElement>(".subtasks .progress-ring");
    expect(ringOf("Parent")?.getAttribute("aria-label")).toBe("1 of 2 subtasks done");
    expect(ringOf("Plain")).toBeFalsy();
    engine.tasks.set("k2", { ...engine.tasks.get("k2")!, status: TaskStatus.DONE });
    await expect.poll(() => ringOf("Parent")?.classList.contains("closed")).toBe(true);
    expect(ringOf("Parent")!.classList.contains("popping")).toBe(true);
    // Celebrations off (the synced celebrations_off): no ring.
    engine.settings.set("s1", settings("s1", "u1", { celebrationsOff: true }));
    await expect.poll(() => ringOf("Parent")).toBeFalsy();
  });

  it("in a cascade the later column lies on top whatever the DOM order: two cards of one start and length, the second column's centre hits it", async () => {
    const now = today();
    const view = reactiveView({ view: "week" });
    // Inserted "z" first, so it comes first in the day; columned by id, "a" is column 0 (the full width).
    const m = await mountCalendar(indexedEngine([timed("z", now, 600, 60), timed("a", now, 600, 60)]), view);
    unmount = m.unmount;
    await m.untilQuiet();
    m.el.scrollTop = 300; // 10:00 well below the sticky rows
    await m.untilQuiet();
    const box = (id: string) => m.el.querySelector<HTMLElement>(`[data-task-id="${id}"]`)!.closest<HTMLElement>(".card")!.getBoundingClientRect();
    const a = box("a");
    const z = box("z");
    expect(a.width).toBeGreaterThan(z.width); // "a" runs under "z"
    expect(z.left).toBeGreaterThan(a.left);
    const hit = document.elementFromPoint(z.left + z.width / 2, z.top + z.height / 2);
    expect(hit?.closest("[data-task-id]")?.getAttribute("data-task-id")).toBe("z");
  });

  it("zoomed in, a held press on a tall card's checkbox completes it; a press on the body sinks the card 1 px a side (owner 2026-11-21)", async () => {
    const now = today();
    const view = reactiveView({ view: "week", pxPerMin: 4 });
    const m = await mountCalendar(indexedEngine([timed("long", now, 600, 360, { title: "Long" })]), view);
    unmount = m.unmount;
    await m.untilQuiet();
    const card = m.el.querySelector<HTMLElement>('[data-key="long"]')!;
    // The card's top 200 px below the scroller's (clear of the sticky rows); 6 hours at 4 px a minute: 1440 px tall.
    m.el.scrollTop += card.getBoundingClientRect().top - m.el.getBoundingClientRect().top - 200;
    await m.untilQuiet();
    expect(card.offsetHeight).toBeGreaterThan(1000);
    // A real press held as a person clicks (Playwright's down, 150 ms, up): the sink's 70 ms ease runs before the
    // release. A fixed `scale: 0.97` moved the checkbox ~20 px down meanwhile and the click reached nothing.
    await userEvent.click(card.querySelector<HTMLInputElement>("input[type=checkbox]")!, { delay: 150 });
    await expect.poll(() => card.classList.contains("done")).toBe(true);
    // `press.ts` measured the press on the checkbox as no sink; one on the body as 1 px a side.
    expect([card.style.getPropertyValue("--sink-x"), card.style.getPropertyValue("--sink-y")]).toEqual(["1", "1"]);
    // Not primary: the gesture controller ignores it, the measurement does not.
    card.querySelector(".title")!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, isPrimary: false }));
    const sink = (prop: string, size: number) => (size * (1 - Number(card.style.getPropertyValue(prop)))) / 2;
    expect(sink("--sink-x", card.offsetWidth)).toBeCloseTo(1, 6);
    expect(sink("--sink-y", card.offsetHeight)).toBeCloseTo(1, 6);
  });

  it("first run: with no live task on the calendar the grid says how to plan one, taking no pointer; the first scheduled task removes it", async () => {
    const view = reactiveView({ view: "week" });
    const engine = indexedEngine([task("u1", { title: "Undated" })]);
    const m = await mountCalendar(engine, view);
    unmount = m.unmount;
    await m.untilQuiet();
    const hint = () => m.el.closest(".calendar")?.querySelector<HTMLElement>(".first-run") ?? document.querySelector<HTMLElement>(".first-run");
    expect(hint()?.textContent).toContain("Drag across the calendar to plan a task");
    expect(getComputedStyle(hint()!).pointerEvents).toBe("none");
    engine.tasks.set("t1", timed("t1", today(), 600, 60));
    await expect.poll(hint).toBeNull();
  });

  it("before the device's data has loaded (no list yet) the grid does not call itself a first run", async () => {
    const engine = indexedEngine([]);
    engine.lists.clear();
    const m = await mountCalendar(engine, reactiveView({ view: "week" }));
    unmount = m.unmount;
    await m.untilQuiet();
    const hint = () => document.querySelector<HTMLElement>(".first-run");
    expect(hint()).toBeNull();
    engine.lists.set("inbox", list("inbox"));
    await expect.poll(hint).not.toBeNull();
  });

  it("a bar's title sits at its bar's start and scrolls with it, without overflow and with it, mid-scroll and at rest (owner 2026-12-16: nothing sticks)", async () => {
    const now = today();
    const home = weekStartDay(now, localeWeekStart());
    const view = reactiveView({ view: "week" });
    const long = (id: string) => task(id, { title: id, scheduleKind: ScheduleKind.ALL_DAY, startDate: isoOf(home + 1), endDate: isoOf(home + 10) });
    const engine = indexedEngine([long("Long")]);
    const m = await mountCalendar(engine, view);
    unmount = m.unmount;
    await m.untilQuiet();
    const lanes = m.el.querySelector<HTMLElement>("[data-header-box]")!;
    const bar = () => m.el.querySelector<HTMLElement>('.bar[data-key="Long"]')!;
    // The content's offset in its bar: the same wherever the ribbon is scrolled.
    const offset = () => bar().querySelector(".content")!.getBoundingClientRect().left - bar().getBoundingClientRect().left;
    const colW = m.el.querySelector<HTMLElement>(".date")!.getBoundingClientRect().width;
    const check = async () => {
      const at = offset();
      expect(at).toBeGreaterThanOrEqual(0);
      expect(at).toBeLessThan(colW);
      // Past the bar's start, before any rest: a sticky title would move off it.
      for (const dx of [2.5 * colW, -colW]) {
        m.el.scrollLeft += dx;
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        expect(Math.abs(offset() - at)).toBeLessThan(1);
      }
      await m.untilQuiet();
      expect(Math.abs(offset() - at)).toBeLessThan(1);
    };
    expect(lanes.classList.contains("scrolls")).toBe(false);
    await check();
    // Three more bars: the lanes scroll; the title still keeps to its bar.
    for (const id of ["L2", "L3", "L4"]) engine.tasks.set(id, long(id));
    await expect.poll(() => lanes.classList.contains("scrolls")).toBe(true);
    await m.untilQuiet();
    await check();
  });

  it("quick period jumps accumulate when the last scroll's rest falls due before the jump's scroll starts", async () => {
    const home = weekStartDay(today(), localeWeekStart());
    const view = reactiveView({ view: "week" });
    const m = await mountCalendar(indexedEngine([]), view);
    unmount = m.unmount;
    await m.untilQuiet();
    // A far jump (instant): its scroll arms the rest.
    view.scrollTo({ by: 10 });
    await expect.poll(() => m.leftDate()).toBe(isoOf(home + 70));
    // A loaded machine (WebKit, make check 2026-12-01): a smooth scroll starts 300 ms after it is asked for, so the
    // armed rest falls due first; it must not end the run of jumps (a lost period) or unpin the path.
    const scrollTo = m.el.scrollTo.bind(m.el);
    m.el.scrollTo = ((o: ScrollToOptions) => {
      if (o.behavior === "smooth") setTimeout(() => scrollTo(o), 300);
      else scrollTo(o);
    }) as typeof m.el.scrollTo;
    view.scrollTo({ by: 1 });
    view.scrollTo({ by: 1 });
    await new Promise((r) => setTimeout(r, 200));
    view.scrollTo({ by: 1 });
    await expect.poll(() => m.leftDate(), { timeout: 5000 }).toBe(isoOf(home + 91));
  });

  it("a bar the window clips has cut edges; a timed bar crossing midnight shows its start time first", async () => {
    const now = today();
    const home = weekStartDay(now, localeWeekStart());
    const view = reactiveView({ view: "week" });
    const long = task("long", { title: "Long", scheduleKind: ScheduleKind.ALL_DAY, startDate: isoOf(home - 30), endDate: isoOf(home + 30) });
    const short = task("short", { title: "Short", scheduleKind: ScheduleKind.ALL_DAY, startDate: isoOf(home + 1), endDate: isoOf(home + 2) });
    const m = await mountCalendar(indexedEngine([long, short, timed("night", home + 3, 22 * 60, 240, { title: "Night" })]), view);
    unmount = m.unmount;
    await m.untilQuiet();
    const bar = (title: string) => [...m.el.querySelectorAll<HTMLElement>(".bar")].find((b) => b.querySelector(".title")?.textContent === title)!;
    expect(bar("Long").classList.contains("cut-start")).toBe(true);
    expect(bar("Long").classList.contains("cut-end")).toBe(true);
    expect(bar("Short").classList.contains("cut-start")).toBe(false);
    expect(bar("Short").classList.contains("cut-end")).toBe(false);
    expect(getComputedStyle(bar("Long")).borderLeftWidth).toBe("0px");
    expect(getComputedStyle(bar("Short")).borderLeftWidth).toBe("0px");
    const night = bar("Night");
    expect([...night.querySelectorAll(".time, .title")].map((e) => e.textContent)).toEqual([formatTime(22 * 60, false), "Night"]);
    expect(night.querySelector("button")!.getAttribute("aria-label")).toMatch(new RegExp(`^Night, .* – .*, from ${formatTime(22 * 60, false)}$`));
  });

  it("a done card or bar keeps its title whole: no strike-through, mounted done or completed here (UX polish 3)", async () => {
    const now = today();
    const allDay = task("bar", { title: "Errand", scheduleKind: ScheduleKind.ALL_DAY, startDate: isoOf(now), endDate: isoOf(now) });
    const done = timed("old", now, 900, 60, { title: "Done before", status: TaskStatus.DONE });
    const m = await mountCalendar(indexedEngine([timed("card", now, 600, 60, { title: "Call" }), allDay, done]), reactiveView({ view: "week" }));
    unmount = m.unmount;
    await m.untilQuiet();
    const item = (key: string) => m.el.querySelector<HTMLElement>(`[data-key="${key}"]`)!;
    const whole = (key: string) => {
      const title = item(key).querySelector<HTMLElement>(".title")!;
      expect(getComputedStyle(title).textDecorationLine, key).toBe("none");
      expect([...title.querySelectorAll("*")].every((el) => getComputedStyle(el).backgroundImage === "none"), key).toBe(true);
    };
    expect(item("old").classList.contains("done")).toBe(true);
    whole("old");
    for (const key of ["card", "bar"]) {
      item(key).querySelector<HTMLInputElement>("input[type=checkbox]")!.click();
      await expect.poll(() => item(key).classList.contains("done")).toBe(true);
      whole(key);
    }
  });

  // Owner 2026-12-11 (a production bug): a box ticked on Saturday's card took the task to Friday, today (the morning's
  // "completed tasks move to today", removed since). A real click on the box of a card or a bar on a day after or before
  // today completes the task where it is: the item stays in its column under the same name (day and time), and the
  // task's schedule is unchanged.
  it("a click on the box of a card or bar on another day completes it in place: same day, same time, same schedule", async () => {
    const now = today();
    const engine = indexedEngine([
      timed("later", now + 1, 12 * 60 + 15, 75, { title: "Prod check" }),
      timed("earlier", now - 1, 9 * 60, 60, { title: "Review" }),
      task("bar", { title: "Groceries", scheduleKind: ScheduleKind.ALL_DAY, startDate: isoOf(now + 1), endDate: isoOf(now + 1) }),
    ]);
    const view = reactiveView({ view: "days", days: 3 });
    const m = await mountCalendar(engine, view);
    unmount = m.unmount;
    // Yesterday, today and tomorrow ("Go to date" on N days keeps the day at the left).
    view.scrollTo({ day: now - 1 });
    // Under load a scroll may start after a quiet spell: wait for the day itself (make check, 2026-11-30).
    await expect.poll(() => m.leftDate()).toBe(isoOf(now - 1));
    await m.untilQuiet();
    const item = (key: string) => m.el.querySelector<HTMLElement>(`[data-key="${key}"]`)!;
    /** The date cell under a one-day bar: the one whose span holds the bar's middle. */
    const dayUnder = (el: HTMLElement) => {
      const r = el.getBoundingClientRect();
      const mid = r.left + r.width / 2;
      return [...m.el.querySelectorAll<HTMLElement>(".date-cell[data-date]")].find((c) => c.getBoundingClientRect().left <= mid && mid < c.getBoundingClientRect().right)?.dataset.date;
    };
    /** Where the item is: its day's column (a card) or the day under it (a bar), and its name, which says the day and the time. */
    const where = (key: string) => [item(key).closest<HTMLElement>(".day[data-date]")?.dataset.date ?? dayUnder(item(key)), item(key).querySelector("button.open")!.getAttribute("aria-label")];
    const keys = ["later", "earlier", "bar"];
    const placed = new Map(keys.map((k) => [k, where(k)]));
    const planned = new Map(keys.map((k) => [k, scheduleOf(engine.tasks.get(k)!)]));
    expect(placed.get("later")![0]).toBe(isoOf(now + 1));
    expect(placed.get("earlier")![0]).toBe(isoOf(now - 1));
    expect(placed.get("bar")![0]).toBe(isoOf(now + 1));
    for (const key of keys) {
      await userEvent.click(item(key).querySelector<HTMLInputElement>("input[type=checkbox]")!);
      await expect.poll(() => engine.tasks.get(key)!.status, { message: key }).toBe(TaskStatus.DONE);
      await m.untilQuiet();
      expect(item(key).classList.contains("done"), key).toBe(true);
      expect(where(key), key).toEqual(placed.get(key));
      expect(sameSchedule(scheduleOf(engine.tasks.get(key)!), planned.get(key)!), key).toBe(true);
    }
  });

  it("a won't-do card and bar stay on their day with data-wont-do, the ✕ box and the --wont-do-* look; a done card has none of it (Won't do 2026-11-22)", async () => {
    const now = today();
    const engine = indexedEngine([
      timed("card", now, 600, 60, { title: "Call", status: TaskStatus.WONT_DO }),
      task("bar", { title: "Errand", scheduleKind: ScheduleKind.ALL_DAY, startDate: isoOf(now), endDate: isoOf(now), status: TaskStatus.WONT_DO }),
      timed("done", now, 900, 60, { title: "Walk", status: TaskStatus.DONE }),
    ]);
    const m = await mountCalendar(engine, reactiveView({ view: "week" }));
    unmount = m.unmount;
    await m.untilQuiet();
    const item = (key: string) => m.el.querySelector<HTMLElement>(`[data-key="${key}"]`)!;
    const token = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    const colour = (value: string) => {
      const probe = document.createElement("div");
      probe.style.backgroundColor = value;
      document.body.append(probe);
      const c = getComputedStyle(probe).backgroundColor;
      probe.remove();
      return c;
    };
    expect(token("--wont-do-opacity")).not.toBe("");
    expect(token("--wont-do-tint")).not.toBe("");
    for (const key of ["card", "bar"]) {
      const el = item(key);
      expect(el.dataset.wontDo, key).toBe("");
      expect(el.classList.contains("done"), key).toBe(false);
      const box = el.querySelector<HTMLInputElement>("input[type=checkbox]")!;
      expect(box.dataset.mark, key).toBe("cross");
      expect(box.checked, key).toBe(true);
      expect(box.getAttribute("aria-label"), key).toBe(`Reopen ${key === "card" ? "Call" : "Errand"}`);
      expect(Number(getComputedStyle(el).opacity), key).toBeCloseTo(Number(token("--wont-do-opacity")), 5);
      expect(getComputedStyle(el).backgroundColor, key).toBe(colour("var(--wont-do-tint)"));
    }
    expect(item("done").dataset.wontDo).toBeUndefined();
    expect(item("done").querySelector<HTMLInputElement>("input[type=checkbox]")!.dataset.mark).toBe("check");
    // A click on the ✕ reopens the task (task.toggleDone): the card stays, open, its look gone.
    item("card").querySelector<HTMLInputElement>("input[type=checkbox]")!.click();
    await expect.poll(() => engine.tasks.get("card")!.status).toBe(TaskStatus.TODO);
    await expect.poll(() => item("card").dataset.wontDo).toBeUndefined();
    expect(item("card").querySelector<HTMLInputElement>("input[type=checkbox]")!.checked).toBe(false);
  });

  // The owner (2026-12-11): a click on a card's box must look like one completion. The app's `completed` port marks the
  // task celebrating; a done card that mounts celebrating plays (a series' done copy), so a card that remounts on another
  // day in the same apply (unmounted in one column, mounted in another) still plays once, and the sync echo that follows
  // (the same row, a new object) plays nothing. A completion itself never moves a task (owner 2026-12-11); the engine
  // here reschedules it to make the remount.
  it("a click on a card's box plays one completion moment, also when the card remounts on another day and the echo follows", async () => {
    const now = today();
    const other = weekStartDay(now, localeWeekStart()) === now ? now + 1 : now - 1;
    const engine = indexedEngine([timed("t1", other, 600, 60)]);
    // The engine moves the done task to today in the same apply (a remount in another column).
    const { startAt, endAt } = timed("t1", now, 600, 60);
    const set = engine.tasks.set.bind(engine.tasks);
    engine.tasks.set = (id, t) => set(id, t.status === TaskStatus.DONE ? { ...t, startAt, endAt } : t);
    const m = await mountCalendar(engine, reactiveView({ view: "week" }));
    unmount = m.unmount;
    m.ui.completed.mockImplementation(({ ids }) => celebrate(ids));
    await m.untilQuiet();
    const column = (el: Element) => el.closest<HTMLElement>("[data-date]")?.dataset.date;
    const plays: (string | undefined)[] = [];
    const onstart = (e: AnimationEvent) => {
      if (e.target instanceof HTMLLabelElement && e.target.querySelector("input[type=checkbox]")) plays.push(column(e.target));
    };
    m.el.addEventListener("animationstart", onstart);
    try {
      const box = () => m.el.querySelector<HTMLInputElement>('[data-key="t1"] input[type=checkbox]')!;
      expect(column(box())).toBe(isoOf(other));
      await userEvent.click(box());
      await expect.poll(() => column(box())).toBe(isoOf(now));
      expect(box().checked).toBe(true);
      await new Promise((r) => setTimeout(r, 100));
      engine.tasks.set("t1", { ...engine.tasks.get("t1")! });
      await new Promise((r) => setTimeout(r, COMPLETE_MS + 200));
      expect(plays).toEqual([isoOf(now)]);
    } finally {
      m.el.removeEventListener("animationstart", onstart);
    }
  });
});

// M4c spec §7: the calendar is one Tab stop walked by `j` / `k` (`stepSelection`) in its reading
// order, the selected item is tinted, focus survives a card remounting on another day, this tab's
// keyboard move reveals the selected card, and the keyboard draft. The harness plays the app's part
// (`select`, `step`; with `keys`, a focus selects and the window's keydown goes to the keymap).

describe("the toolbar's centre (motto)", () => {
  // The tests read the window's width before they mount; the harness sets it on mount, so set it first (alone, a test
  // would otherwise read the runner's default width).
  beforeEach(() => page.viewport(WIDTH, HEIGHT));
  const center = (text: string) =>
    createRawSnippet(() => ({
      render: () => `<span data-testid="center" style="display:block;overflow:hidden;white-space:nowrap;text-overflow:ellipsis">${text}</span>`,
    }));
  function bar(width: number, left = 0) {
    const el = document.createElement("div");
    el.style.cssText = `position:fixed;left:${left}px;top:${900 - 48}px;height:48px;width:${width}px;display:flex;align-items:center`;
    document.body.append(el);
    return el;
  }
  const boxes = (el: HTMLElement) => {
    const month = el.querySelector<HTMLElement>(".month")!.getBoundingClientRect();
    const view = el.querySelector<HTMLElement>(".view-switch")!.getBoundingClientRect();
    return { month: month.left, view: [view.left, view.width] };
  };

  // Top bar controls 2026-11-30: the bar's right group is wider than the logo, so the toolbar sits off the window's
  // middle; the centre still sits in the window's middle, or as near it as the cells beside leave room for, uncut.
  const middleOf = (e: Element) => {
    const r = e.getBoundingClientRect();
    return r.left + r.width / 2;
  };
  const centreOf = (el: HTMLElement) => el.querySelector<HTMLElement>('[data-testid="center"]')!;

  it("with room, the centre's middle is the window's middle (within 1 px), though the toolbar is off it", async () => {
    const vw = document.documentElement.clientWidth;
    const el = bar(vw - 300, 60);
    const m = await mountCalendar(indexedEngine([]), reactiveView(), { toolbarTarget: el, center: center("not to win, but not to lose") });
    unmount = () => (m.unmount(), el.remove());
    await expect.poll(() => el.querySelector('[data-testid="center"]')).toBeTruthy();
    expect(Math.abs(middleOf(el.querySelector(".toolbar")!) - vw / 2)).toBeGreaterThan(50);
    await expect.poll(() => Math.abs(middleOf(centreOf(el)) - vw / 2)).toBeLessThanOrEqual(1);
  });

  it("the toolbar's centre is at its place in the first frame it is painted, and stays there (owner 2026-12-22: the motto slid right on every reload)", async () => {
    const el = bar(document.documentElement.clientWidth - 300, 60);
    const seen: number[] = [];
    let on = true;
    const channel = new MessageChannel();
    channel.port1.onmessage = () => centreOf(el) && seen.push(middleOf(centreOf(el))); // after the frame's paint
    const sample = () => {
      if (!on) return;
      // Only a frame that began with the centre in the page: mounted after this frame, it is measured before any paint
      // of its own (90 px off, by chance on a slow machine).
      if (centreOf(el)) channel.port2.postMessage(0);
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
    const m = await mountCalendar(indexedEngine([]), reactiveView(), { toolbarTarget: el, center: center("not to win") });
    unmount = () => (m.unmount(), el.remove());
    await expect.poll(() => seen.length).toBeGreaterThan(12);
    on = false;
    expect(Math.max(...seen) - Math.min(...seen)).toBeLessThan(1);
  });

  it("short of room for the middle, the centre sits right after the start cell, uncut", async () => {
    const vw = document.documentElement.clientWidth;
    const plain = bar(600, 0);
    const a = await mountCalendar(indexedEngine([]), reactiveView(), { toolbarTarget: plain });
    const start = plain.querySelector<HTMLElement>(".view-group")!.getBoundingClientRect().right;
    a.unmount();
    plain.remove();
    // The toolbar ends where the words would end if centred on the window: no room to centre them, room to show them.
    const el = bar(Math.round(start + 40 + 200), 0);
    const m = await mountCalendar(indexedEngine([]), reactiveView(), { toolbarTarget: el, center: center("not to win") });
    unmount = () => (m.unmount(), el.remove());
    await expect.poll(() => el.querySelector('[data-testid="center"]')).toBeTruthy();
    const c = centreOf(el);
    expect(c.scrollWidth).toBeLessThanOrEqual(c.clientWidth);
    expect(c.getBoundingClientRect().left).toBeGreaterThanOrEqual(start);
    expect(middleOf(c)).toBeLessThan(vw / 2);
  });

  it("a long unbroken centre is ellipsised and moves neither the month nor the view switch", async () => {
    const plain = bar(800);
    const a = await mountCalendar(indexedEngine([]), reactiveView(), { toolbarTarget: plain });
    const before = boxes(plain);
    a.unmount();
    plain.remove();
    const el = bar(800);
    const m = await mountCalendar(indexedEngine([]), reactiveView(), { toolbarTarget: el, center: center("x".repeat(300)) });
    unmount = () => (m.unmount(), el.remove());
    const c = el.querySelector<HTMLElement>('[data-testid="center"]')!;
    expect(c.scrollWidth).toBeGreaterThan(c.clientWidth);
    expect(boxes(el)).toEqual(before);
  });

  it("no centre at the calendar's own top (no toolbar target)", async () => {
    const m = await mountCalendar(indexedEngine([]), reactiveView(), { center: center("hidden") });
    unmount = m.unmount;
    expect(document.querySelector('[data-testid="center"]')).toBeNull();
  });
});

// UX polish 4: the period label is a button; it opens a month grid (`MonthMenu`, a lazy chunk) on the
// month shown, the visible days selected and today marked. A day picked there runs `calendar.goToDate
// {day}`, which scrolls and focuses the calendar in one run: the focus port is wired as `Shell` wires it
// (a microtask, then `focusScroller`), since a focus that scrolled stopped the smooth jump in flight (the
// owner's real click on a day did nothing). The toolbar sits in a top bar, as in the app.
describe("the month dropdown (UX polish 4)", () => {
  const ws = (day: number) => weekStartDay(day, localeWeekStart());
  const menu = () => document.querySelector<HTMLElement>('[role="dialog"][aria-label="Go to date"]');
  const cell = (day: number) => menu()?.querySelector<HTMLElement>(`[role="gridcell"][data-date="${isoOf(day)}"]`) ?? null;

  async function mount() {
    const bar = document.createElement("div");
    bar.style.cssText = "position:fixed;left:0;top:0;height:48px;width:1400px;display:flex;align-items:center;z-index:1";
    document.body.append(bar);
    const view = reactiveView({ view: "week" });
    const m = await mountCalendar(indexedEngine([]), view, { toolbarTarget: bar, keys: true });
    unmount = () => (m.unmount(), bar.remove());
    m.ui.focus.mockImplementation((t) => {
      if (t.kind === "calendar") queueMicrotask(() => m.calendar.focusScroller());
    });
    await m.untilQuiet();
    const button = bar.querySelector<HTMLButtonElement>(".toolbar button.month")!;
    const run = vi.spyOn(m.commands, "run");
    return { m, view, bar, button, run };
  }

  /** Shows `day` in the open grid, paging it by its own "Next month" button when `day` is past it. */
  async function reveal(day: number) {
    if (!cell(day)) await userEvent.click(menu()!.querySelector<HTMLElement>('button[aria-label="Next month"]')!);
    await expect.poll(() => cell(day)).not.toBeNull();
    return cell(day)!;
  }

  it("the month button opens it on the month shown, the visible days selected and today marked; the button again closes it", async () => {
    const { m, button } = await mount();
    const from = ws(today());
    expect(button.getAttribute("aria-expanded")).toBe("false");
    await userEvent.click(button);
    await expect.poll(menu).not.toBeNull();
    expect(button.getAttribute("aria-expanded")).toBe("true");
    const c = dateOfEpochDay(from);
    expect(menu()!.querySelector('[aria-live="polite"]')!.textContent).toBe(c.toLocaleString("en-US", { month: "long", year: "numeric" }));
    const selected = [...menu()!.querySelectorAll<HTMLElement>('[role="gridcell"][aria-selected="true"]')].map((e) => e.dataset.date);
    expect(selected).toEqual(Array.from({ length: 7 }, (_, i) => isoOf(from + i)));
    expect(menu()!.querySelector('[aria-current="date"]')?.getAttribute("data-date")).toBe(isoOf(today()));
    // Focus is in the grid (its tab stop: the first visible day), so the arrows work at once.
    await expect.poll(() => document.activeElement?.getAttribute("data-date")).toBe(isoOf(from));
    await userEvent.click(button);
    await expect.poll(menu).toBeNull();
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(m.leftDate()).toBe(isoOf(from));
  });

  it("a real click on a day next week closes it and moves the calendar to that week's start, the calendar focused", async () => {
    const { m, button, run } = await mount();
    const from = ws(today());
    await userEvent.click(button);
    await expect.poll(menu).not.toBeNull();
    // Close enough for the smooth jump (not the instant one of a far day).
    const target = from + 9;
    await userEvent.click(await reveal(target));
    await expect.poll(menu).toBeNull();
    expect(run.mock.calls).toEqual([["calendar.goToDate", { day: target }]]);
    await m.untilQuiet();
    expect(m.leftDate()).toBe(isoOf(ws(target)));
    expect(document.activeElement).toBe(m.el);
    expect(m.ui.pickDate).not.toHaveBeenCalled();
  });

  it("Esc and a press outside close it without moving the calendar", async () => {
    const { m, bar, button, run } = await mount();
    const from = ws(today());
    await userEvent.click(button);
    await expect.poll(menu).not.toBeNull();
    await userEvent.keyboard("{Escape}");
    await expect.poll(menu).toBeNull();
    await userEvent.click(button);
    await expect.poll(menu).not.toBeNull();
    // The top bar's empty middle.
    await userEvent.click(bar, { position: { x: 700, y: 24 } });
    await expect.poll(menu).toBeNull();
    await m.untilQuiet();
    expect(run).not.toHaveBeenCalledWith("calendar.goToDate", expect.anything());
    expect(m.leftDate()).toBe(isoOf(from));
  });

  it("a drag across days picks the day it started on, once (no range in a go-to-date grid)", async () => {
    const { m, button, run } = await mount();
    const from = ws(today());
    await userEvent.click(button);
    await expect.poll(menu).not.toBeNull();
    const start = from + 7;
    const a = await reveal(start);
    const b = cell(start + 1) ?? cell(start - 1)!;
    // A mouse drag: the grid picks its first day as the pointer enters the next one, then extends.
    a.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, buttons: 1, pointerType: "mouse" }));
    b.dispatchEvent(new PointerEvent("pointerenter", { button: 0, buttons: 1, pointerType: "mouse" }));
    window.dispatchEvent(new PointerEvent("pointerup", { button: 0, buttons: 0, pointerType: "mouse" }));
    await expect.poll(menu).toBeNull();
    expect(run.mock.calls).toEqual([["calendar.goToDate", { day: start }]]);
    await m.untilQuiet();
    expect(m.leftDate()).toBe(isoOf(ws(start)));
  });
});
