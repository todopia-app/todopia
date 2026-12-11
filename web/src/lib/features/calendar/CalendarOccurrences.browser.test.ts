import { afterEach, beforeEach, describe, expect, it } from "vitest";
import "../../ui/tokens.css";
import { RepeatMode, ScheduleKind, TaskStatus } from "../../core/pb/todopia/sync/v1/entities_pb";
import { userEvent } from "vitest/browser";
import { dateOfEpochDay, formatDay, formatTimeRange, localeHour12 } from "../../core/time";
import { scheduleOf } from "../../model/schedule";
import { celebrate } from "../../ui";
import { indexedEngine, isoOf, mountCalendar, reactiveView, timed, today } from "../../../../test/calendar-harness";
import { task } from "../../../../test/sync-fixtures";
import { loadDraft } from "./draft-chunk";

let unmount: (() => void) | undefined;
beforeEach(async () => {
  await loadDraft();
});
afterEach(() => {
  unmount?.();
  unmount = undefined;
});

describe("Calendar occurrences (M5b)", () => {
  const frames = async (n: number) => {
    for (let i = 0; i < n; i++) await new Promise<void>((r) => requestAnimationFrame(() => r()));
  };
  const daily = (now: number) => timed("t1", now, 600, 60, { title: "Stand-up", rrule: "FREQ=DAILY;COUNT=3", repeatMode: RepeatMode.DUE });
  const cardOf = (m: { el: HTMLElement }, key: string) => m.el.querySelector<HTMLElement>(`.card[data-key="${CSS.escape(key)}"]`);
  const openOf = (m: { el: HTMLElement }, key: string) => cardOf(m, key)?.querySelector<HTMLElement>("[data-task-open]") ?? null;

  it("a series shows its current card and faded upcoming ones, each with the repeat icon and a name that says so", async () => {
    const now = today();
    const m = await mountCalendar(indexedEngine([daily(now), timed("t2", now, 720, 60, { title: "Plain" })]), reactiveView({ view: "days", days: 4 }));
    unmount = m.unmount;
    await m.untilQuiet();
    const series = [...m.el.querySelectorAll<HTMLElement>('.card:has([data-task-id="t1"])')].map((c) => ({
      key: c.dataset.key,
      occ: c.querySelector<HTMLElement>("[data-task-open]")!.dataset.occurrence,
      day: c.closest<HTMLElement>(".day[data-date]")!.dataset.date,
      virtual: c.classList.contains("virtual"),
    }));
    expect(series.sort((a, b) => (a.day! < b.day! ? -1 : 1))).toEqual([
      { key: "t1", occ: isoOf(now), day: isoOf(now), virtual: false },
      { key: `t1/${isoOf(now + 1)}`, occ: isoOf(now + 1), day: isoOf(now + 1), virtual: true },
      { key: `t1/${isoOf(now + 2)}`, occ: isoOf(now + 2), day: isoOf(now + 2), virtual: true },
    ]);
    expect(getComputedStyle(cardOf(m, `t1/${isoOf(now + 1)}`)!).opacity).toBe("0.7");
    expect(getComputedStyle(cardOf(m, "t1")!).opacity).toBe("1");
    for (const key of ["t1", `t1/${isoOf(now + 1)}`]) {
      const icon = cardOf(m, key)!.querySelector(".title svg")!;
      expect(icon.getAttribute("aria-hidden")).toBe("true");
      expect(icon.getAttribute("width")).toBe("16");
    }
    expect(cardOf(m, "t2")!.querySelector("svg:not(.check svg)")).toBeNull();
    const ends = formatTimeRange(600, 660, localeHour12());
    const range = `${ends.start}–${ends.end}`;
    expect(openOf(m, "t1")!.getAttribute("aria-label")).toBe(`Stand-up, ${formatDay(dateOfEpochDay(now), "chip")}, ${range}, repeats`);
    expect(openOf(m, `t1/${isoOf(now + 1)}`)!.getAttribute("aria-label")).toBe(`Stand-up, ${formatDay(dateOfEpochDay(now + 1), "chip")}, ${range}, upcoming occurrence`);
    expect(openOf(m, "t2")!.getAttribute("aria-label")).not.toMatch(/repeats|occurrence/);
  });

  it("an all-day series' bars: the current one and a faded upcoming one, keyed, named, opening and completing their occurrence", async () => {
    const now = today();
    const s = task("t3", { title: "Gym", scheduleKind: ScheduleKind.ALL_DAY, startDate: isoOf(now), endDate: isoOf(now), rrule: "FREQ=DAILY;COUNT=2", repeatMode: RepeatMode.DUE });
    const m = await mountCalendar(indexedEngine([s]), reactiveView({ view: "days", days: 4 }));
    unmount = m.unmount;
    await m.untilQuiet();
    const bar = (key: string) => m.el.querySelector<HTMLElement>(`.bar[data-key="${CSS.escape(key)}"]`);
    const key = `t3/${isoOf(now + 1)}`;
    expect([...m.el.querySelectorAll<HTMLElement>(".bar")].map((b) => b.dataset.key).sort()).toEqual(["t3", key]);
    expect(bar(key)!.classList.contains("virtual")).toBe(true);
    expect(bar("t3")!.classList.contains("virtual")).toBe(false);
    expect(bar(key)!.querySelector(".repeat svg")).not.toBeNull();
    const button = bar(key)!.querySelector<HTMLElement>("[data-task-open]")!;
    expect(button.dataset.taskId).toBe("t3");
    expect(button.dataset.occurrence).toBe(isoOf(now + 1));
    expect(button.getAttribute("aria-label")).toBe(`Gym, ${formatDay(dateOfEpochDay(now + 1), "chip")}, upcoming occurrence`);
    expect(bar("t3")!.querySelector("[data-task-open]")!.getAttribute("aria-label")).toMatch(/, repeats$/);
    button.click();
    expect(m.ui.openEditor).toHaveBeenLastCalledWith(expect.objectContaining({ id: "t3", occurrence: isoOf(now + 1) }));
    bar(key)!.querySelector<HTMLInputElement>("input[type=checkbox]")!.click();
    await expect.poll(() => bar(key)).toBeNull();
    expect(m.engine.tasks.get("t3")!.exdates).toEqual([isoOf(now + 1)]);
  });

  it("a click on an upcoming card opens the editor on that occurrence; its checkbox completes that occurrence alone", async () => {
    const now = today();
    const m = await mountCalendar(indexedEngine([daily(now)]), reactiveView({ view: "days", days: 4 }));
    unmount = m.unmount;
    await m.untilQuiet();
    const key = `t1/${isoOf(now + 1)}`;
    openOf(m, key)!.click();
    expect(m.ui.openEditor).toHaveBeenLastCalledWith(expect.objectContaining({ id: "t1", occurrence: isoOf(now + 1) }));
    cardOf(m, key)!.querySelector<HTMLInputElement>("input[type=checkbox]")!.click();
    // A done copy and the occurrence's exdate; the series stays where it is. The copy is on today: a completed task
    // moves to the day it is completed (owner 2026-12-11, `settings.moveDoneToToday`, on by default).
    await expect.poll(() => cardOf(m, key)).toBeNull();
    const copy = [...m.engine.tasks.values()].find((t) => t.id !== "t1")!;
    expect(copy.status).toBe(TaskStatus.DONE);
    expect(copy.rrule).toBe("");
    expect(m.engine.tasks.get("t1")!.exdates).toEqual([isoOf(now + 1)]);
    expect(scheduleOf(m.engine.tasks.get("t1")!)).toEqual(scheduleOf(daily(now)));
    await expect.poll(() => cardOf(m, copy.id)?.closest<HTMLElement>(".day[data-date]")?.dataset.date).toBe(isoOf(now));
    expect(cardOf(m, copy.id)!.classList.contains("done")).toBe(true);
    expect(cardOf(m, copy.id)!.querySelector(".title svg")).toBeNull();
    expect(cardOf(m, `t1/${isoOf(now + 2)}`)).not.toBeNull();
  });

  // The completion moment of a repeating task (spec 2026-11-18 §1 "Occurrences"): the clicked box is replaced by the
  // done copy's box, which mounts checked; it flashes while its id is celebrating. The series' own box never does.
  it("completing a series' current card: the done copy's box plays the completion; the series' card at the next date does not", async () => {
    const now = today();
    const m = await mountCalendar(indexedEngine([daily(now)]), reactiveView({ view: "days", days: 4 }));
    unmount = m.unmount;
    m.ui.completed.mockImplementation(({ ids }) => celebrate(ids));
    await m.untilQuiet();
    const box = (key: string) => cardOf(m, key)!.querySelector<HTMLElement>("label.box")!;
    cardOf(m, "t1")!.querySelector<HTMLInputElement>("input[type=checkbox]")!.click();
    const copy = () => [...m.engine.tasks.values()].find((t) => t.id !== "t1")?.id;
    await expect.poll(copy).toBeDefined();
    const id = copy()!;
    await expect.poll(() => cardOf(m, id)?.closest<HTMLElement>(".day[data-date]")?.dataset.date).toBe(isoOf(now));
    expect(box(id).classList.contains("completing")).toBe(true);
    await expect.poll(() => cardOf(m, "t1")?.closest<HTMLElement>(".day[data-date]")?.dataset.date).toBe(isoOf(now + 1));
    expect(box("t1").classList.contains("completing")).toBe(false);
    expect(box("t1").classList.contains("flash")).toBe(false);
  });

  it("completing an all-day series' bar: the done copy's bar plays the completion", async () => {
    const now = today();
    const s = task("t3", { title: "Gym", scheduleKind: ScheduleKind.ALL_DAY, startDate: isoOf(now), endDate: isoOf(now), rrule: "FREQ=DAILY;COUNT=3", repeatMode: RepeatMode.DUE });
    const m = await mountCalendar(indexedEngine([s]), reactiveView({ view: "days", days: 4 }));
    unmount = m.unmount;
    m.ui.completed.mockImplementation(({ ids }) => celebrate(ids));
    await m.untilQuiet();
    const bar = (key: string) => m.el.querySelector<HTMLElement>(`.bar[data-key="${CSS.escape(key)}"]`);
    bar("t3")!.querySelector<HTMLInputElement>("input[type=checkbox]")!.click();
    const copy = () => [...m.engine.tasks.values()].find((t) => t.id !== "t3")?.id;
    await expect.poll(() => bar(copy() ?? "")).not.toBeNull();
    expect(bar(copy()!)!.querySelector("label.box")!.classList.contains("completing")).toBe(true);
    await expect.poll(() => bar("t3")).not.toBeNull();
    expect(bar("t3")!.querySelector("label.box")!.classList.contains("completing")).toBe(false);
  });

  // A21: a key that consumes the selected occurrence (`x`, `shift+→`) moves the selection to its copy
  // (the `select` port); the calendar then focuses the copy, not a neighbour of the card that went,
  // so the next key acts on the copy instead of eating another occurrence.
  const keyed = async (startKey: string, keys: string, copyDay: number, after: (copy: string, m: Awaited<ReturnType<typeof mountCalendar>>) => void) => {
    const now = today();
    const m = await mountCalendar(indexedEngine([daily(now)]), reactiveView({ view: "days", days: 4 }), { keys: true });
    unmount = m.unmount;
    await m.untilQuiet();
    openOf(m, startKey.replace("D", isoOf(now + 1)))!.focus();
    await frames(1);
    await userEvent.keyboard(keys);
    const copy = () => [...m.engine.tasks.values()].find((t) => t.id !== "t1")?.id;
    await expect.poll(copy).toBeDefined();
    await frames(2);
    const c = copy()!;
    expect(m.ui.selection()?.id).toBe(c);
    expect(document.activeElement).toBe(openOf(m, c));
    expect([...m.el.querySelectorAll<HTMLElement>(".card.selected")].map((x) => x.dataset.key)).toEqual([c]);
    expect(openOf(m, c)!.closest<HTMLElement>(".day[data-date]")!.dataset.date).toBe(isoOf(copyDay));
    await userEvent.keyboard(keys);
    await frames(2);
    after(c, m);
    // No other occurrence was eaten: one copy, the series' last occurrence still drawn.
    expect(m.engine.tasks.size).toBe(2);
    expect(cardOf(m, `t1/${isoOf(now + 2)}`)).not.toBeNull();
  };

  it("x on an upcoming card selects and focuses the done copy; a second x marks the copy as not done", async () => {
    const now = today();
    // The done copy lands on today (owner 2026-12-11: completed tasks move to the day they are completed).
    await keyed("t1/D", "x", now, (c, m) => {
      expect(m.engine.tasks.get(c)!.status).toBe(TaskStatus.TODO);
      expect(m.engine.tasks.get("t1")!.exdates).toEqual([isoOf(now + 1)]);
      expect(document.activeElement).toBe(openOf(m, c));
    });
  });

  it("x on the current card selects and focuses the done copy, not the series' card at its next date", async () => {
    const now = today();
    await keyed("t1", "x", now, (c, m) => {
      expect(m.engine.tasks.get(c)!.status).toBe(TaskStatus.TODO);
      expect(scheduleOf(m.engine.tasks.get("t1")!)).toEqual(scheduleOf(timed("t1", now + 1, 600, 60)));
      expect(document.activeElement).toBe(openOf(m, c));
    });
  });

  it("shift+→ on an upcoming card selects and focuses the detached copy; the next shift+→ moves the copy", async () => {
    const now = today();
    await keyed("t1/D", "{Shift>}{ArrowRight}{/Shift}", now + 2, (c, m) => {
      expect(scheduleOf(m.engine.tasks.get(c)!)).toEqual(scheduleOf(timed(c, now + 3, 600, 60)));
      expect(m.engine.tasks.get("t1")!.exdates).toEqual([isoOf(now + 1)]);
      expect(document.activeElement).toBe(openOf(m, c));
    });
  });

  it("shift+→ on the current card selects and focuses the detached copy; the next shift+→ moves the copy, not the series", async () => {
    const now = today();
    await keyed("t1", "{Shift>}{ArrowRight}{/Shift}", now + 1, (c, m) => {
      expect(scheduleOf(m.engine.tasks.get(c)!)).toEqual(scheduleOf(timed(c, now + 2, 600, 60)));
      expect(scheduleOf(m.engine.tasks.get("t1")!)).toEqual(scheduleOf(timed("t1", now + 1, 600, 60)));
      expect(document.activeElement).toBe(openOf(m, c));
    });
  });

  it("shift+→ that detaches an upcoming card past the last visible day reveals the copy, then focuses and keeps it selected", async () => {
    const now = today();
    const m = await mountCalendar(indexedEngine([daily(now)]), reactiveView({ view: "days", days: 2 }), { keys: true });
    unmount = m.unmount;
    await m.untilQuiet();
    openOf(m, `t1/${isoOf(now + 1)}`)!.focus();
    await frames(1);
    await userEvent.keyboard("{Shift>}{ArrowRight}{/Shift}");
    const copy = () => [...m.engine.tasks.values()].find((t) => t.id !== "t1")?.id;
    await expect.poll(copy).toBeDefined();
    await m.untilQuiet();
    const c = copy()!;
    await expect.poll(() => document.activeElement === openOf(m, c)).toBe(true);
    expect(m.ui.selection()?.id).toBe(c);
    expect(m.leftDate()).toBe(isoOf(now + 1));
  });

  it("j / k walk the occurrences in reading order with their dates, and only the selected occurrence is outlined", async () => {
    const now = today();
    const m = await mountCalendar(indexedEngine([daily(now), timed("t2", now, 720, 60, { title: "Plain" })]), reactiveView({ view: "days", days: 4 }));
    unmount = m.unmount;
    await m.untilQuiet();
    const walked = [];
    for (let i = 0; i < 4; i++) {
      const s = m.step(1);
      walked.push(s && { id: s.id, occurrence: s.occurrence });
      await frames(1);
    }
    expect(walked).toEqual([
      { id: "t1", occurrence: isoOf(now) },
      { id: "t2", occurrence: undefined },
      { id: "t1", occurrence: isoOf(now + 1) },
      { id: "t1", occurrence: isoOf(now + 2) },
    ]);
    const outlined = () => [...m.el.querySelectorAll<HTMLElement>(".card.selected")].map((c) => c.dataset.key);
    expect(outlined()).toEqual([`t1/${isoOf(now + 2)}`]);
    expect(document.activeElement).toBe(openOf(m, `t1/${isoOf(now + 2)}`));
    expect(m.step(-1)).toEqual({ id: "t1", surface: "calendar", occurrence: isoOf(now + 1) });
    await frames(1);
    expect(outlined()).toEqual([`t1/${isoOf(now + 1)}`]);
    // The current occurrence's date names its own card (the task's).
    m.select("t1", isoOf(now));
    await frames(1);
    expect(outlined()).toEqual(["t1"]);
    expect(openOf(m, "t1")!.tabIndex).toBe(0);
  });
});

// Multi-selection spec §4.4 (ADR 0023): a set of two or more selected tasks is outlined on every card
// and bar of theirs, in every input mode, by a 2 px `::after` overlay in `--selection-ring`; the
// primary's keyboard ring moves outside; a single selection looks as before. One `Set` of item keys
// reaches the grid, so a toggle changes the class of the items whose state changed only.
