import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../ui/tokens.css";
import { ScheduleKind } from "../../core/pb/todopia/sync/v1/entities_pb";
import { server, userEvent } from "vitest/browser";
import { atWallTime, dateOfEpochDay, formatDay, formatTime, localeWeekStart, wallClock } from "../../core/time";
import { weekStartDay } from "../../model/ribbon";
import { scheduleOf } from "../../model/schedule";
import { preferences } from "../../model/settings";
import { draftSlot } from "./keyboard";
import { indexedEngine, isoOf, mountCalendar, reactiveView, timed, today, ZONE } from "../../../../test/calendar-harness";
import { settings, task } from "../../../../test/sync-fixtures";
import { center, press } from "../../../../test/gestures-harness";
import type { UserSettings } from "../../core/pb/todopia/sync/v1/entities_pb";
import { loadDraft } from "./draft-chunk";

let unmount: (() => void) | undefined;
beforeEach(async () => {
  await loadDraft();
});
afterEach(() => {
  unmount?.();
  unmount = undefined;
});

describe("Calendar keyboard (M4c)", () => {
  const home = () => weekStartDay(today(), localeWeekStart());
  const open = (m: { el: HTMLElement }, title: string) => m.el.querySelector<HTMLElement>(`[data-task-open][aria-label^="${title},"]`);
  const stops = (m: { el: HTMLElement }) => [...m.el.querySelectorAll<HTMLElement>("[data-task-open]")].filter((b) => b.tabIndex === 0);
  const titleOf = (el: Element | null) => el?.getAttribute("aria-label")?.split(",")[0];
  const dayOf = (el: Element | null) => el?.closest<HTMLElement>(".day[data-date]")?.dataset.date;
  const frames = async (n: number) => {
    for (let i = 0; i < n; i++) await new Promise<void>((r) => requestAnimationFrame(() => r()));
  };
  /** The grid's visible rows, in client px: below the sticky date row and header, above the bottom edge. */
  const area = (m: { el: HTMLElement }) => {
    const top = m.el.querySelector("[data-header-box]")!.getBoundingClientRect().bottom;
    return { top, bottom: m.el.getBoundingClientRect().top + m.el.clientHeight };
  };
  const allDay = (id: string, from: number, to: number) => task(id, { title: id, scheduleKind: ScheduleKind.ALL_DAY, startDate: isoOf(from), endDate: isoOf(to) });

  it("one card or bar is the Tab stop: the first in reading order, the selected one while it is in view; checkboxes and buffer days are out", async () => {
    const h = home();
    const view = reactiveView({ view: "week" });
    const m = await mountCalendar(
      indexedEngine([
        allDay("Across", h - 3, h + 1),
        allDay("Before", h - 2, h - 2),
        timed("t1", h - 1, 600, 60, { title: "Buffer" }),
        timed("t2", h, 600, 60, { title: "Shown" }),
        timed("t3", h + 2, 540, 60, { title: "Later" }),
      ]),
      view,
    );
    unmount = m.unmount;
    await m.untilQuiet();
    expect(m.leftDate()).toBe(isoOf(h));
    // The bar running onto the screen is listed on the first visible day, before its cards.
    expect(stops(m).map(titleOf)).toEqual(["Across"]);
    for (const box of m.el.querySelectorAll<HTMLInputElement>("input[type=checkbox]")) expect(box.tabIndex).toBe(-1);
    for (const name of ["Buffer", "Before", "Shown", "Later"]) expect(open(m, name)!.tabIndex).toBe(-1);

    m.select("t3");
    await frames(1);
    expect(stops(m).map(titleOf)).toEqual(["Later"]);
    expect(open(m, "Later")!.closest(".card")!.classList.contains("selected")).toBe(true);
    // A selection off screen (a buffer day's card): the first item is the stop again.
    m.select("t1");
    await frames(1);
    expect(stops(m).map(titleOf)).toEqual(["Across"]);
    expect(open(m, "Buffer")!.closest(".card")!.classList.contains("selected")).toBe(true);

    // Chromium only: WebKit on macOS, like Safari by default, tabs through text fields alone.
    if (server.browser !== "chromium") return;
    m.select(undefined);
    await frames(1);
    // From the toolbar's last control (the sidebar toggle since it lives there, open or hidden), Tab enters the grid.
    const controls = [...document.querySelectorAll<HTMLElement>('[aria-label="Calendar controls"] button')];
    controls[controls.length - 1]!.focus();
    await userEvent.keyboard("{Tab}");
    expect(titleOf(document.activeElement)).toBe("Across");
    await m.untilQuiet();
    expect(m.leftDate()).toBe(isoOf(h));
    await userEvent.keyboard("{Tab}");
    expect(m.el.contains(document.activeElement)).toBe(false);
  });

  it("stepSelection walks a day's header bar before its cards and on to the next day, stops at the ends, never scrolls sideways", async () => {
    const h = home();
    const view = reactiveView({ view: "week" });
    const m = await mountCalendar(
      indexedEngine([
        timed("t1", h, 600, 60, { title: "A" }),
        allDay("B", h + 1, h + 2),
        timed("t3", h + 1, 540, 60, { title: "C" }),
        timed("t5", h + 1, 23 * 60, 30, { title: "D" }),
      ]),
      view,
    );
    unmount = m.unmount;
    await m.untilQuiet();
    m.el.scrollTop = 0;
    const left = m.el.scrollLeft;
    const walked: (string | undefined)[] = [];
    for (let i = 0; i < 4; i++) {
      const s = m.step(1);
      expect(s?.surface).toBe("calendar");
      walked.push(titleOf(document.activeElement));
      await frames(1);
    }
    expect(walked).toEqual(["A", "B", "C", "D"]);
    expect(m.el.scrollLeft).toBe(left);
    // D (23:00) was below the visible rows: revealed vertically.
    const r = open(m, "D")!.getBoundingClientRect();
    const a = area(m);
    expect(r.top).toBeGreaterThanOrEqual(a.top - 1);
    expect(r.bottom).toBeLessThanOrEqual(a.bottom + 1);
    // At the end nothing moves.
    expect(m.step(1)).toBeUndefined();
    expect(titleOf(document.activeElement)).toBe("D");
    expect(m.step(-1)?.id).toBe("t3");
    expect(titleOf(document.activeElement)).toBe("C");
    // Without a selection `k` starts from the last item.
    m.select(undefined);
    await frames(1);
    expect(m.step(-1)?.id).toBe("t5");
    expect(m.el.scrollLeft).toBe(left);
  });

  it("changing the selection changes two items only", async () => {
    const h = home();
    const tasks = Array.from({ length: 12 }, (_, i) => timed(`t${i + 1}`, h + (i % 7), 480 + i * 30, 30, { title: `N${i + 1}` }));
    const m = await mountCalendar(indexedEngine(tasks), reactiveView({ view: "week" }));
    unmount = m.unmount;
    await m.untilQuiet();
    m.select("t2");
    await frames(2);
    const touched = new Set<string>();
    const obs = new MutationObserver((rs) => {
      for (const r of rs) {
        const item = (r.target instanceof Element ? r.target : r.target.parentElement)?.closest("[data-task-item]");
        const id = item?.querySelector("[data-task-id]")?.getAttribute("data-task-id");
        touched.add(id ?? "(other)");
      }
    });
    obs.observe(m.el, { subtree: true, attributes: true, childList: true, characterData: true });
    m.select("t5");
    await frames(2);
    obs.disconnect();
    expect([...touched].sort()).toEqual(["t2", "t5"]);
  });

  it("focus follows the selected card when a keyboard move takes it to the next day, and falls to the next item when it is trashed", async () => {
    const h = home();
    const m = await mountCalendar(
      indexedEngine([timed("t1", h + 1, 600, 60, { title: "S" }), timed("t3", h + 1, 720, 60, { title: "T" }), timed("t5", h + 3, 600, 60, { title: "U" })]),
      reactiveView({ view: "week" }),
    );
    unmount = m.unmount;
    await m.untilQuiet();
    m.step(1);
    expect(titleOf(document.activeElement)).toBe("S");
    expect(m.commands.run("task.shift", { id: "t1", days: 1 })).toBe("ran");
    await expect.poll(() => dayOf(open(m, "S"))).toBe(isoOf(h + 2));
    await frames(1);
    expect(document.activeElement).toBe(open(m, "S"));
    // Reading order is now T (h + 1), S (h + 2), U (h + 3): trashing S moves focus to U.
    expect(m.commands.run("task.delete", { id: "t1" })).toBe("ran");
    await expect.poll(() => open(m, "S")).toBeNull();
    await frames(1);
    expect(titleOf(document.activeElement)).toBe("U");
  });

  const shiftKey = (key: "ArrowRight" | "ArrowLeft" | "ArrowDown" | "ArrowUp") => userEvent.keyboard(`{Shift>}{${key}}{/Shift}`);

  it("this tab's keyboard move reveals the selected card past the last visible day and below the bottom; a delta or a run without a key (a drop) scrolls nothing", async () => {
    const h = home();
    const engine = indexedEngine([timed("t1", h + 5, 600, 60, { title: "S" }), timed("t3", h + 2, 600, 60, { title: "V" })]);
    const m = await mountCalendar(engine, reactiveView({ view: "week" }), { keys: true });
    unmount = m.unmount;
    await m.untilQuiet();

    // A delta (another device) moving the focused, selected card a day on: nothing scrolls.
    m.select("t3");
    open(m, "V")!.focus({ preventScroll: true });
    await frames(1);
    const top = m.el.scrollTop;
    engine.tasks.set("t3", timed("t3", h + 7, 600, 60, { title: "V" }));
    await expect.poll(() => dayOf(open(m, "V"))).toBe(isoOf(h + 7));
    await m.untilQuiet();
    expect(m.leftDate()).toBe(isoOf(h));
    expect(m.el.scrollTop).toBe(top);

    // A run that no key started (a gesture's drop runs `task.setSchedule` so) with the selected
    // card focused: no automatic scroll after a pointer gesture.
    open(m, "S")!.focus({ preventScroll: true });
    await frames(1);
    expect(m.ui.selection()?.id).toBe("t1");
    m.commands.run("task.setSchedule", { id: "t1", schedule: scheduleOf(timed("t1", h + 7, 600, 60)), session: "drop-1" });
    await expect.poll(() => dayOf(open(m, "S"))).toBe(isoOf(h + 7));
    await m.untilQuiet();
    expect(m.leftDate()).toBe(isoOf(h));

    // This tab's key: the ribbon shows the card's week.
    m.commands.run("task.setSchedule", { id: "t1", schedule: scheduleOf(timed("t1", h + 6, 600, 60)), session: "drop-2" });
    await expect.poll(() => dayOf(open(m, "S"))).toBe(isoOf(h + 6));
    open(m, "S")!.focus({ preventScroll: true });
    await frames(1);
    await shiftKey("ArrowRight");
    await expect.poll(() => m.leftDate(), { timeout: 3000 }).toBe(isoOf(h + 7));
    await m.untilQuiet();
    expect(document.activeElement).toBe(open(m, "S"));

    // Its bottom just inside the visible rows, then 15 minutes later: scrolled back in.
    const r0 = open(m, "S")!.getBoundingClientRect();
    m.el.scrollTop += r0.bottom - area(m).bottom + 5;
    await frames(1);
    await shiftKey("ArrowDown");
    await frames(3);
    const r = open(m, "S")!.getBoundingClientRect();
    expect(r.bottom).toBeLessThanOrEqual(area(m).bottom + 1);
  });

  it("a bar moved by a key into a lane below the shown ones keeps the focus and is scrolled into view in the lanes; the ribbon does not move", async () => {
    const h = home();
    const engine = indexedEngine([
      allDay("Bar", h + 1, h + 1),
      allDay("X1", h + 2, h + 5),
      allDay("X2", h + 2, h + 5),
      allDay("X3", h + 2, h + 5),
    ]);
    const m = await mountCalendar(engine, reactiveView({ view: "week" }), { keys: true });
    unmount = m.unmount;
    await m.untilQuiet();
    const lanes = m.el.querySelector<HTMLElement>("[data-header-box]")!;
    open(m, "Bar")!.focus({ preventScroll: true });
    await frames(1);
    expect(m.ui.selection()?.id).toBe("Bar");
    const left = m.el.scrollLeft;
    const top = m.el.scrollTop;
    await shiftKey("ArrowRight"); // onto X1–X3's days: its lane 0 is taken, it goes to lane 3
    await expect.poll(() => engine.tasks.get("Bar")!.startDate).toBe(isoOf(h + 2));
    await frames(2);
    expect(document.activeElement).toBe(open(m, "Bar"));
    const r = open(m, "Bar")!.getBoundingClientRect();
    const box = lanes.getBoundingClientRect();
    expect(r.top).toBeGreaterThanOrEqual(box.top - 0.5);
    expect(r.bottom).toBeLessThanOrEqual(box.bottom + 0.5);
    expect(lanes.scrollTop).toBeGreaterThan(0);
    await m.untilQuiet();
    expect([m.el.scrollLeft, m.el.scrollTop]).toEqual([left, top]);
  });

  it("j / k walk every bar, those below the shown lanes included, and scroll each into view in the lanes", async () => {
    const h = home();
    const m = await mountCalendar(
      indexedEngine([allDay("A", h, h), allDay("B", h, h), allDay("C", h, h), allDay("D", h, h), timed("t1", h, 600, 60, { title: "Card" })]),
      reactiveView({ view: "week" }),
    );
    unmount = m.unmount;
    await m.untilQuiet();
    const lanes = m.el.querySelector<HTMLElement>("[data-header-box]")!;
    const inLanes = (title: string) => {
      const r = open(m, title)!.getBoundingClientRect();
      const box = lanes.getBoundingClientRect();
      return r.top >= box.top - 0.5 && r.bottom <= box.bottom + 0.5;
    };
    const left = m.el.scrollLeft;
    const seen: string[] = [];
    for (let i = 0; i < 4; i++) {
      const s = m.step(1);
      seen.push(s!.id);
      await frames(1);
      expect(document.activeElement).toBe(open(m, s!.id));
      expect(inLanes(s!.id)).toBe(true);
    }
    expect(seen).toEqual(["A", "B", "C", "D"]);
    expect(lanes.scrollTop).toBeGreaterThan(0);
    expect(m.step(1)?.id).toBe("t1");
    // Back up: A, in the first lane, is scrolled back in.
    for (let i = 0; i < 4; i++) m.step(-1);
    await frames(1);
    expect(m.ui.selection()?.id).toBe("A");
    expect(inLanes("A")).toBe(true);
    expect(lanes.scrollTop).toBeLessThanOrEqual(1); // the first lane's own gap
    expect(m.el.scrollLeft).toBe(left);
  });

  it("keyboard moves faster than the reveal's scroll (Day view, a frame apart) end with the card focused and its day shown", async () => {
    const now = today();
    const m = await mountCalendar(indexedEngine([timed("t1", now, 600, 60, { title: "S" })]), reactiveView({ view: "day" }), { keys: true });
    unmount = m.unmount;
    await m.untilQuiet();
    open(m, "S")!.focus({ preventScroll: true });
    await frames(1);
    for (let i = 0; i < 5; i++) {
      await shiftKey("ArrowRight");
      await frames(1);
    }
    await m.untilQuiet();
    expect(dayOf(open(m, "S"))).toBe(isoOf(now + 5));
    expect(m.leftDate()).toBe(isoOf(now + 5));
    expect(document.activeElement).toBe(open(m, "S"));
  });

  it("a card scrolled out of the window with the focus keeps the selection: no other item takes the focus", async () => {
    const h = home();
    const view = reactiveView({ view: "week" });
    const m = await mountCalendar(indexedEngine([allDay("Long", h - 30, h + 30), timed("t1", h + 1, 600, 60, { title: "A" })]), view, { keys: true });
    unmount = m.unmount;
    await m.untilQuiet();
    open(m, "A")!.focus({ preventScroll: true });
    await frames(1);
    expect(m.ui.selection()?.id).toBe("t1");
    view.scrollTo({ by: 2 });
    await m.untilQuiet();
    expect(open(m, "A")).toBeNull(); // its column left the window
    expect(titleOf(document.activeElement)).not.toBe("Long");
    expect(m.ui.selection()?.id).toBe("t1");
  });

  it("openDraftAtSlot opens a draft at the next quarter hour today, in view; Enter creates it with a client id and focuses its card", async () => {
    const h = home();
    const m = await mountCalendar(indexedEngine([]), reactiveView({ view: "week" }));
    unmount = m.unmount;
    await m.untilQuiet();
    const now = wallClock(Date.now(), ZONE);
    const slot = draftSlot({ today: now.day, left: h, days: 7, nowMin: now.minute, durationMin: preferences(m.engine, undefined).defaultDurationMin });
    // Scrolled away from the slot first: the draft is brought into view.
    m.el.scrollTop = slot.minute < 720 ? m.el.scrollHeight : 0;
    await frames(1);
    m.calendar.openDraftAtSlot();
    await expect.poll(() => document.activeElement?.closest("[data-draft]")).toBeTruthy();
    const field = document.activeElement as HTMLInputElement;
    expect(field.getAttribute("aria-label")).toContain(formatTime(slot.minute, false));
    const r = field.closest("[data-draft]")!.getBoundingClientRect();
    const a = area(m);
    expect(r.top).toBeGreaterThanOrEqual(a.top - 1);
    expect(r.top).toBeLessThan(a.bottom);

    const run = vi.spyOn(m.commands, "run");
    await userEvent.keyboard("Plan{Enter}");
    await expect.poll(() => titleOf(document.activeElement)).toBe("Plan");
    const call = run.mock.calls.find((c) => c[0] === "task.create")!;
    const id = (call[1] as { id?: string }).id;
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(document.activeElement!.getAttribute("data-task-id")).toBe(id);
    expect(dayOf(document.activeElement)).toBe(isoOf(slot.day));
  });

  it("openDraftAtSlot on a calendar shown in this same turn focuses the draft at once and scrolls it into view after the re-measure", async () => {
    // The narrow shell's `shift+c` from the lists pane: the pane is shown, then the draft opened in
    // the same turn (inside the user's gesture, so iOS raises the keyboard); the ribbon has no box
    // until its ResizeObserver re-measures it (which puts its old vertical scroll back).
    const h = home();
    const m = await mountCalendar(indexedEngine([]), reactiveView({ view: "week" }));
    unmount = m.unmount;
    await m.untilQuiet();
    const now = wallClock(Date.now(), ZONE);
    const slot = draftSlot({ today: now.day, left: h, days: 7, nowMin: now.minute, durationMin: preferences(m.engine, undefined).defaultDurationMin });
    m.el.scrollTop = slot.minute < 720 ? m.el.scrollHeight : 0;
    await frames(2);
    const pane = m.el.closest(".calendar")!.parentElement as HTMLElement;
    pane.style.display = "none";
    await frames(3);
    pane.style.display = "flex";
    m.calendar.openDraftAtSlot();
    await Promise.resolve();
    await Promise.resolve();
    expect(document.activeElement?.closest("[data-draft]")).toBeTruthy();
    await frames(2);
    const r = document.activeElement!.closest("[data-draft]")!.getBoundingClientRect();
    const a = area(m);
    expect(r.top).toBeGreaterThanOrEqual(a.top - 1);
    expect(r.top).toBeLessThan(a.bottom);
    expect(m.leftDate()).toBe(isoOf(h));
  });

  it("openDraftAtSlot opens at 09:00 on the left day when today is not visible", async () => {
    const view = reactiveView({ view: "week" });
    const m = await mountCalendar(indexedEngine([]), view);
    unmount = m.unmount;
    await m.untilQuiet();
    view.scrollTo({ by: 2 });
    const left = home() + 14;
    // The smooth jump's end, not 300 ms without a scroll event: after a main-thread stall under load the quiet poll
    // can run before the pending scroll events (make check, 2026-12-01: `leftDate()` read mid-jump, undefined).
    await expect.poll(() => m.leftDate(), { timeout: 5000 }).toBe(isoOf(left));
    await m.untilQuiet();
    m.calendar.openDraftAtSlot();
    await expect.poll(() => document.activeElement?.closest("[data-draft]")).toBeTruthy();
    expect(document.activeElement!.getAttribute("aria-label")).toContain(formatTime(9 * 60, false));
    expect(document.activeElement!.getAttribute("aria-label")).toContain(formatDay(dateOfEpochDay(left), "chip"));
  });

  it("a titled draft left by Tab is created, an empty one discarded; a programmatic blur keeps it", async () => {
    const m = await mountCalendar(indexedEngine([]), reactiveView({ view: "week" }));
    unmount = m.unmount;
    await m.untilQuiet();
    const draft = () => document.querySelector(".ribbon [data-draft]");
    const todayButton = [...document.querySelectorAll<HTMLButtonElement>(".calendar .toolbar button")].find((b) => b.textContent?.trim() === "Today")!;
    const titles = () => [...m.engine.tasks.values()].map((t) => t.title);

    m.calendar.openDraftAtSlot();
    await expect.poll(draft).not.toBeNull();
    await userEvent.keyboard("Tabbed");
    todayButton.focus();
    await expect.poll(draft).toBeNull();
    expect(titles()).toEqual(["Tabbed"]);
    expect(document.activeElement).toBe(todayButton);

    m.calendar.openDraftAtSlot();
    await expect.poll(draft).not.toBeNull();
    todayButton.focus();
    await expect.poll(draft).toBeNull();
    expect(titles()).toEqual(["Tabbed"]);

    m.calendar.openDraftAtSlot();
    await expect.poll(draft).not.toBeNull();
    await userEvent.keyboard("Kept");
    (document.activeElement as HTMLElement).blur();
    await frames(2);
    expect(draft()).not.toBeNull();
    expect(titles()).toEqual(["Tabbed"]);

    // Focus moving into a dialog outside the calendar (the palette, the cheat sheet) keeps it too.
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    dialog.innerHTML = "<button>Inside</button>";
    document.body.append(dialog);
    try {
      draft()!.querySelector("input")!.focus();
      dialog.querySelector("button")!.focus();
      await frames(2);
      expect(draft()).not.toBeNull();
      expect(titles()).toEqual(["Tabbed"]);
    } finally {
      dialog.remove();
    }
  });

  it("openDraftAtSlot on an open draft that lost the focus focuses its field again", async () => {
    const m = await mountCalendar(indexedEngine([]), reactiveView({ view: "week" }));
    unmount = m.unmount;
    await m.untilQuiet();
    m.calendar.openDraftAtSlot();
    await expect.poll(() => document.activeElement?.closest("[data-draft]")).toBeTruthy();
    (document.activeElement as HTMLElement).blur();
    await frames(1);
    m.calendar.openDraftAtSlot();
    await expect.poll(() => document.activeElement?.closest("[data-draft]")).toBeTruthy();
  });

  it("Space on a focused card opens the full editor once, never the compact one first; Enter opens the compact one", async () => {
    const h = home();
    const m = await mountCalendar(indexedEngine([timed("t1", h + 1, 600, 60, { title: "S" })]), reactiveView({ view: "week" }), { keys: true });
    unmount = m.unmount;
    await m.untilQuiet();
    open(m, "S")!.focus({ preventScroll: true });
    expect(m.ui.selection()?.id).toBe("t1");
    await userEvent.keyboard(" ");
    await frames(2);
    expect(m.ui.openEditor.mock.calls).toEqual([[{ id: "t1", mode: "full" }]]);
    m.ui.closeEditor();
    m.ui.openEditor.mockClear();
    open(m, "S")!.focus({ preventScroll: true });
    await userEvent.keyboard("{Enter}");
    await frames(2);
    expect(m.ui.openEditor.mock.calls).toEqual([[{ id: "t1", mode: "compact" }]]);
  });

  it("j and k through the keymap step the selection (nav.next / nav.prev)", async () => {
    const h = home();
    const m = await mountCalendar(indexedEngine([timed("t1", h, 600, 60, { title: "A" }), timed("t3", h + 1, 600, 60, { title: "B" })]), reactiveView({ view: "week" }), {
      keys: true,
    });
    unmount = m.unmount;
    await m.untilQuiet();
    m.calendar.focusScroller();
    await userEvent.keyboard("j");
    expect(titleOf(document.activeElement)).toBe("A");
    await userEvent.keyboard("j");
    expect(titleOf(document.activeElement)).toBe("B");
    await userEvent.keyboard("k");
    expect(titleOf(document.activeElement)).toBe("A");
  });

  it("scrollTo({day}) goes to that day, in Week to the start of its week", async () => {
    const h = home();
    const view = reactiveView({ view: "week" });
    const m = await mountCalendar(indexedEngine([]), view);
    unmount = m.unmount;
    await m.untilQuiet();
    view.scrollTo({ day: h + 17 });
    await m.untilQuiet();
    expect(m.leftDate()).toBe(isoOf(h + 14));
    view.setView("day");
    await m.untilQuiet();
    view.scrollTo({ day: h + 3 });
    await m.untilQuiet();
    expect(m.leftDate()).toBe(isoOf(h + 3));
  });
});

// M5b spec §6.1 (ADR 0017): every occurrence of a repeating task is an item of the calendar — the
// current one drawn as the task, the upcoming ones faded — with the repeat icon, names that say so,
// and the open, the checkbox and the keyboard acting on that occurrence. N days from today, so the
// upcoming ones are on screen (C1: none before today).

// Hide the night (spec 2026-11-30 §6, §8 cases 14, 23, 24): the calendar's reveals open a collapsed night for an item
// wholly inside it (and it stays open); the paths that do not move the calendar open nothing; the roving Tab stop's
// default is the first item that is not hidden.
describe("Calendar keyboard with the night hidden", () => {
  const home = () => weekStartDay(today(), localeWeekStart());
  const NIGHT: Partial<UserSettings> = { nightHidden: true, nightStartMin: 60, nightEndMin: 420 };
  const open = (m: { el: HTMLElement }, title: string) => m.el.querySelector<HTMLElement>(`[data-task-open][aria-label^="${title},"]`);
  const titleOf = (el: Element | null) => el?.getAttribute("aria-label")?.split(",")[0];
  const stops = (m: { el: HTMLElement }) => [...m.el.querySelectorAll<HTMLElement>("[data-task-open]")].filter((b) => b.tabIndex === 0);
  const frames = async (n: number) => {
    for (let i = 0; i < n; i++) await new Promise<void>((r) => requestAnimationFrame(() => r()));
  };
  const area = (m: { el: HTMLElement }) => {
    const top = m.el.querySelector("[data-header-box]")!.getBoundingClientRect().bottom;
    return { top, bottom: m.el.getBoundingClientRect().top + m.el.clientHeight };
  };
  /** The element is wholly inside the grid's visible rows (a pixel of tolerance). */
  const inView = (m: { el: HTMLElement }, el: Element) => {
    const r = el.getBoundingClientRect();
    const a = area(m);
    return r.top >= a.top - 1 && r.bottom <= a.bottom + 1;
  };
  const shiftDown = () => userEvent.keyboard("{Shift>}{ArrowDown}{/Shift}");

  async function mountNight(tasks: Parameters<typeof indexedEngine>[0], o: { night?: Partial<UserSettings>; keys?: boolean; selection?: boolean } = {}) {
    const engine = indexedEngine(tasks);
    engine.settings.set("s1", settings("s1", "u1", o.night ?? NIGHT));
    const view = reactiveView({ view: "week" });
    const m = await mountCalendar(engine, view, { userId: "u1", keys: o.keys, selection: o.selection });
    unmount = m.unmount;
    await m.untilQuiet();
    return { m, engine, view };
  }

  afterEach(() => {
    vi.useRealTimers();
  });

  it("j from 00:30's card onto a hidden 02:00 card opens the night, which stays open, and focuses the card in view", async () => {
    const h = home();
    const { m, view } = await mountNight([timed("t1", h, 30, 15, { title: "Early" }), timed("t2", h, 120, 60, { title: "Hidden" })]);
    expect(open(m, "Hidden")).toBeNull();
    expect(m.step(1)?.id).toBe("t1");
    expect(view.nightOpen).toBe(false);
    expect(m.step(1)?.id).toBe("t2");
    expect(view.nightOpen).toBe(true);
    expect(document.activeElement).toBe(open(m, "Hidden"));
    expect(inView(m, open(m, "Hidden")!)).toBe(true);
    // Not auto-opened: k back to the first card leaves it open.
    expect(m.step(-1)?.id).toBe("t1");
    await frames(2);
    expect(view.nightOpen).toBe(true);
  });

  it("task.shift (⇧↓) moving 00:30–00:45 into 01:00 opens the night and keeps the card focused, in view", async () => {
    const h = home();
    const { m, view, engine } = await mountNight([timed("t1", h + 1, 30, 15, { title: "Early" })], { keys: true });
    open(m, "Early")!.focus({ preventScroll: true });
    await frames(1);
    expect(m.ui.selection()?.id).toBe("t1");
    await shiftDown(); // 00:45–01:00: touches the night, not inside it
    await frames(2);
    expect(view.nightOpen).toBe(false);
    await shiftDown(); // 01:00–01:15: wholly inside
    await expect.poll(() => view.nightOpen).toBe(true);
    expect(scheduleOf(engine.tasks.get("t1")!)).toMatchObject({ kind: "timed" });
    await expect.poll(() => document.activeElement).toBe(open(m, "Early"));
    await frames(2);
    expect(inView(m, open(m, "Early")!)).toBe(true);
  });

  it("the keyboard draft at now 03:00 opens at 07:00 (night 01:00–07:00), in view; the night stays collapsed", async () => {
    vi.useFakeTimers({ now: atWallTime(dateOfEpochDay(today()), 180, ZONE).epochMilliseconds, toFake: ["Date"], shouldAdvanceTime: true });
    const { m, view } = await mountNight([]);
    m.el.scrollTop = m.el.scrollHeight;
    await frames(1);
    m.calendar.openDraftAtSlot();
    await expect.poll(() => document.activeElement?.closest("[data-draft]")).toBeTruthy();
    expect(document.activeElement!.getAttribute("aria-label")).toContain(`, ${formatTime(420, false)}–`);
    await frames(2);
    expect(inView(m, document.activeElement!.closest("[data-draft]")!)).toBe(true);
    expect(view.nightOpen).toBe(false);
  });

  it("the keyboard draft with no today on screen lands at 10:00 in a night 01:00–10:00 (09:00 is inside it)", async () => {
    const { m, view } = await mountNight([], { night: { nightHidden: true, nightStartMin: 60, nightEndMin: 600 } });
    view.scrollTo({ by: 2 });
    await m.untilQuiet();
    m.calendar.openDraftAtSlot();
    await expect.poll(() => document.activeElement?.closest("[data-draft]")).toBeTruthy();
    expect(document.activeElement!.getAttribute("aria-label")).toContain(`, ${formatTime(600, false)}–`);
    await frames(2);
    expect(inView(m, document.activeElement!.closest("[data-draft]")!)).toBe(true);
  });

  it("with no selection the Tab stop is the first item that is not hidden; Tab into the calendar lands there", async () => {
    const h = home();
    const { m, view } = await mountNight([timed("t1", h, 120, 60, { title: "Hidden" }), timed("t2", h, 600, 60, { title: "Shown" })]);
    expect(stops(m).map(titleOf)).toEqual(["Shown"]);
    // Chromium only: WebKit on macOS, like Safari by default, tabs through text fields alone.
    if (server.browser !== "chromium") return;
    const controls = [...document.querySelectorAll<HTMLElement>('[aria-label="Calendar controls"] button')];
    controls[controls.length - 1]!.focus();
    // The night's own Tab stop (the strip label "Show night hours, …") may come first; the first item Tab lands on is
    // the visible one.
    await userEvent.keyboard("{Tab}");
    if (!document.activeElement?.hasAttribute("data-task-open")) await userEvent.keyboard("{Tab}");
    expect(titleOf(document.activeElement)).toBe("Shown");
    expect(view.nightOpen).toBe(false);
  });

  it("a sidebar click on a hidden task opens nothing", async () => {
    const h = home();
    const { m, view } = await mountNight([timed("t1", h, 120, 60, { title: "Hidden" })], { selection: true });
    m.selection!.selection.set({ id: "t1", surface: "sidebar" });
    await frames(2);
    expect(view.nightOpen).toBe(false);
    expect(open(m, "Hidden")).toBeNull();
  });

  it("a notification click (task.reveal) on a hidden task opens the night and reveals its card", async () => {
    const h = home();
    const { m, view } = await mountNight([timed("t1", h + 2, 120, 60, { title: "Hidden" }), timed("t2", h + 3, 600, 60, { title: "Shown" })]);
    expect(m.commands.run("task.reveal", { id: "t2" })).toBe("ran");
    await frames(2);
    expect(view.nightOpen).toBe(false);
    expect(m.commands.run("task.reveal", { id: "t1" })).toBe("ran");
    await expect.poll(() => open(m, "Hidden")).not.toBeNull();
    expect(view.nightOpen).toBe(true);
    expect(m.ui.openEditor).toHaveBeenLastCalledWith({ id: "t1", mode: "full" });
  });

  it("the range edited so the selected card becomes hidden: the selection stays, the night stays collapsed; a keyboard move from it reveals it", async () => {
    const h = home();
    const { m, view, engine } = await mountNight([timed("t1", h + 1, 480, 30, { title: "Morning" }), timed("t2", h + 1, 600, 60, { title: "Later" })], { keys: true });
    open(m, "Morning")!.focus({ preventScroll: true });
    await frames(1);
    expect(m.ui.selection()?.id).toBe("t1");
    engine.settings.set("s1", settings("s1", "u1", { ...NIGHT, nightEndMin: 540 }));
    await expect.poll(() => open(m, "Morning")).toBeNull();
    await frames(2);
    expect(view.nightOpen).toBe(false);
    expect(m.ui.selection()?.id).toBe("t1");
    m.calendar.focusScroller();
    await shiftDown(); // 08:15–08:45: still inside 01:00–09:00
    await expect.poll(() => view.nightOpen).toBe(true);
    await expect.poll(() => open(m, "Morning")).not.toBeNull();
    await frames(2);
    expect(inView(m, open(m, "Morning")!)).toBe(true);
  });

  it("Tab into the calendar while the selected card is hidden reveals it: the night opens, the card takes the focus, the selection stays", async () => {
    // Chromium only: WebKit on macOS, like Safari by default, tabs through text fields alone.
    if (server.browser !== "chromium") return;
    const h = home();
    const { m, view, engine } = await mountNight([timed("t1", h + 1, 480, 30, { title: "Morning" }), timed("t2", h + 1, 600, 60, { title: "Later" })], { keys: true });
    open(m, "Morning")!.focus({ preventScroll: true });
    await frames(1);
    engine.settings.set("s1", settings("s1", "u1", { ...NIGHT, nightEndMin: 540 }));
    await expect.poll(() => open(m, "Morning")).toBeNull();
    await frames(2);
    expect(view.nightOpen).toBe(false);
    const controls = [...document.querySelectorAll<HTMLElement>('[aria-label="Calendar controls"] button')];
    controls[controls.length - 1]!.focus();
    // The night's own Tab stop (its strip label) comes first, then the calendar's.
    await userEvent.keyboard("{Tab}");
    if (!document.activeElement?.closest("[data-task-item]")) await userEvent.keyboard("{Tab}");
    expect(view.nightOpen).toBe(true);
    expect(m.ui.selection()?.id).toBe("t1");
    expect(document.activeElement).toBe(open(m, "Morning"));
    expect(inView(m, open(m, "Morning")!)).toBe(true);
  });

  it("a key while a gesture holds the ribbon opens nothing: the night waits; after the release j reveals the hidden card", async () => {
    const h = home();
    const { m, view } = await mountNight([timed("t1", h, 120, 60, { title: "Hidden" }), timed("t2", h + 1, 600, 60, { title: "Drag" })]);
    m.el.scrollTop = 0;
    await m.untilQuiet();
    const from = center(open(m, "Drag")!);
    const drag = press(from.x, from.y);
    await drag.to(from.x, from.y + 40);
    expect(m.step(1)).toBeUndefined();
    expect(view.nightOpen).toBe(false);
    drag.up();
    await m.untilQuiet();
    expect(view.nightOpen).toBe(false);
    expect(m.step(1)?.id).toBe("t1");
    expect(view.nightOpen).toBe(true);
    expect(document.activeElement).toBe(open(m, "Hidden"));
  });
});
