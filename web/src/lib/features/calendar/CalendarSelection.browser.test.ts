import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../ui/tokens.css";
import { RepeatMode, ScheduleKind, TaskStatus } from "../../core/pb/todopia/sync/v1/entities_pb";
import { userEvent } from "vitest/browser";
import { dateOfEpochDay, formatDay, localeWeekStart } from "../../core/time";
import { weekStartDay } from "../../model/ribbon";
import { trackInputMode } from "../../ui";
import { indexedEngine, isoOf, mountCalendar, reactiveView, timed, today } from "../../../../test/calendar-harness";
import { cover, task } from "../../../../test/sync-fixtures";
import { loadDraft } from "./draft-chunk";

let unmount: (() => void) | undefined;
beforeEach(async () => {
  await loadDraft();
});
afterEach(() => {
  unmount?.();
  unmount = undefined;
});

describe("Calendar selection set (multi-select)", () => {
  const frames = async (n: number) => {
    for (let i = 0; i < n; i++) await new Promise<void>((r) => requestAnimationFrame(() => r()));
  };
  const card = (m: { el: HTMLElement }, key: string) => m.el.querySelector<HTMLElement>(`.card[data-key="${CSS.escape(key)}"]`)!;
  const bar = (m: { el: HTMLElement }, key: string) => m.el.querySelector<HTMLElement>(`.bar[data-key="${CSS.escape(key)}"]`)!;
  const ringColor = () => {
    const probe = document.createElement("i");
    probe.style.color = "color-mix(in oklch, var(--selection-ring) 58%, transparent)";
    document.body.append(probe);
    const c = getComputedStyle(probe).color;
    probe.remove();
    return c;
  };
  const three = (now: number) => [
    timed("a", now, 540, 60, { title: "A" }),
    timed("b", now, 660, 60, { title: "B" }),
    timed("c", now, 780, 60, { title: "C" }),
  ];
  const mount = async (tasks: ReturnType<typeof timed>[]) => {
    const m = await mountCalendar(indexedEngine(tasks), reactiveView({ view: "week" }));
    unmount = m.unmount;
    await m.untilQuiet();
    return m;
  };

  afterEach(() => {
    document.documentElement.removeAttribute("data-input");
    document.documentElement.removeAttribute("data-theme");
  });

  it("with a group of two, both cards carry .in-set and a ::after outline in every input mode, pointer included", async () => {
    const m = await mount(three(today()));
    m.setGroup({ id: "a" }, { id: "b" });
    await expect.poll(() => card(m, "a").classList.contains("in-set")).toBe(true);
    expect(card(m, "b").classList.contains("in-set")).toBe(true);
    expect(card(m, "c").classList.contains("in-set")).toBe(false);
    for (const mode of ["pointer", "keyboard"]) {
      document.documentElement.dataset.input = mode;
      for (const key of ["a", "b"]) {
        const after = getComputedStyle(card(m, key), "::after");
        expect([mode, key, after.content], "drawn").toEqual([mode, key, '""']);
        expect([after.position, parseFloat(after.borderTopWidth) > 0, after.borderTopStyle, after.pointerEvents]).toEqual(["absolute", true, "solid", "none"]);
        expect(after.borderTopColor).toBe(ringColor());
      }
    }
    expect(getComputedStyle(card(m, "c"), "::after").content).toBe("none");
    // The ring colour is the token's, per theme.
    const light = ringColor();
    document.documentElement.dataset.theme = "dark";
    expect(ringColor()).not.toBe(light);
    expect(getComputedStyle(card(m, "a"), "::after").borderTopColor).toBe(ringColor());
  });

  it("the primary in keyboard mode has its ring outside (outline-offset 1px); the other members keep none", async () => {
    const m = await mount(three(today()));
    m.select("a");
    m.setGroup({ id: "a" }, { id: "b" });
    await expect.poll(() => card(m, "a").classList.contains("in-set")).toBe(true);
    document.documentElement.dataset.input = "keyboard";
    const ring = getComputedStyle(card(m, "a"));
    // The width snaps to device pixels (1.5px reads 1px at 1x): only the style and the offset are the set's.
    expect([ring.outlineStyle, ring.outlineOffset]).toEqual(["solid", "1px"]);
    expect(getComputedStyle(card(m, "b")).outlineStyle).toBe("none");
    document.documentElement.dataset.input = "pointer";
    expect(getComputedStyle(card(m, "a")).outlineStyle).toBe("none");
  });

  it("a single selection draws no set outline and keeps the inset keyboard ring", async () => {
    const m = await mount(three(today()));
    m.select("a");
    await expect.poll(() => card(m, "a").classList.contains("selected")).toBe(true);
    document.documentElement.dataset.input = "keyboard";
    expect(card(m, "a").classList.contains("in-set")).toBe(false);
    expect(getComputedStyle(card(m, "a"), "::after").content).toBe("none");
    const ring = getComputedStyle(card(m, "a"));
    expect(ring.outlineStyle).toBe("solid");
    expect(parseFloat(ring.outlineOffset)).toBeLessThanOrEqual(-1);
    // A group of one is no group: the harness (as `Shell`) hands none.
    m.setGroup({ id: "a" });
    await frames(2);
    expect(card(m, "a").classList.contains("in-set")).toBe(false);
  });

  it("in a cascade the set keeps its layers: a primary under the others does not rise over them; a single selection does", async () => {
    const now = today();
    // "big" runs under "small" (column 0 at the full width, "small" column 1 on top).
    const m = await mount([timed("big", now, 540, 300, { title: "Big" }), timed("small", now, 600, 60, { title: "Small" })]);
    m.el.scrollTop = 300; // 10:00 well below the sticky rows
    await m.untilQuiet();
    const hit = () => {
      const s = card(m, "small").getBoundingClientRect();
      return document.elementFromPoint(s.left + s.width / 2, s.top + s.height / 2)?.closest("[data-task-id]")?.getAttribute("data-task-id");
    };
    m.select("big");
    m.setGroup({ id: "big" }, { id: "small" });
    await expect.poll(() => card(m, "small").classList.contains("in-set")).toBe(true);
    expect(card(m, "big").classList.contains("selected")).toBe(true);
    expect(hit()).toBe("small");
    // Alone, the selected card comes to the top, so its whole title and ring show.
    m.setGroup();
    await expect.poll(() => card(m, "big").classList.contains("in-set")).toBe(false);
    expect(hit()).toBe("big");
  });

  it("adding a third member changes the class of that card only (the other cards' nodes and classes are as before)", async () => {
    const m = await mount(three(today()));
    m.setGroup({ id: "a" }, { id: "b" });
    await expect.poll(() => card(m, "b").classList.contains("in-set")).toBe(true);
    const before = new Map([...m.el.querySelectorAll<HTMLElement>(".card")].map((c) => [c.dataset.key!, { node: c, cls: c.getAttribute("class") }]));
    expect(before.size).toBe(3);
    m.setGroup({ id: "a" }, { id: "b" }, { id: "c" });
    await expect.poll(() => card(m, "c").classList.contains("in-set")).toBe(true);
    for (const [key, was] of before) {
      const now = card(m, key);
      expect([key, now === was.node]).toEqual([key, true]);
      if (key !== "c") expect([key, now.getAttribute("class")]).toEqual([key, was.cls]);
    }
    // And removing a member clears that card's class only.
    m.setGroup({ id: "a" }, { id: "c" });
    await expect.poll(() => card(m, "b").classList.contains("in-set")).toBe(false);
    expect(card(m, "a").classList.contains("in-set")).toBe(true);
    expect(card(m, "c").classList.contains("in-set")).toBe(true);
  });

  it("a covered card in a set carries the outline above its cover, and no white inner ring beside the outside ring", async () => {
    const now = today();
    const m = await mount([timed("a", now, 540, 60, { title: "A", cover: cover() }), timed("b", now, 660, 60, { title: "B" })]);
    m.select("a");
    m.setGroup({ id: "a" }, { id: "b" });
    await expect.poll(() => card(m, "a").classList.contains("in-set")).toBe(true);
    const a = card(m, "a");
    expect(a.classList.contains("cover")).toBe(true);
    for (const mode of ["pointer", "keyboard"]) {
      document.documentElement.dataset.input = mode;
      const after = getComputedStyle(a, "::after");
      expect([mode, after.content, parseFloat(after.borderTopWidth) > 0, after.borderTopStyle]).toEqual([mode, '""', true, "solid"]);
      expect(after.borderTopColor).toBe(ringColor());
      // Above the cover: the overlay is painted last, over the button; the cover is the card's own background.
      expect(after.position).toBe("absolute");
      expect(after.backgroundImage).toBe("none");
    }
    document.documentElement.dataset.input = "keyboard";
    expect(getComputedStyle(a.querySelector(":scope > .open")!).boxShadow).toBe("none");
    expect(getComputedStyle(a).outlineOffset).toBe("1px");
  });

  it("a header bar in the set carries the outline too (a covered one included); the primary's keyboard ring moves outside it", async () => {
    const now = today();
    const allDay = (id: string, over = {}) => task(id, { title: id, scheduleKind: ScheduleKind.ALL_DAY, startDate: isoOf(now), endDate: isoOf(now), ...over });
    const m = await mount([allDay("A"), allDay("B", { cover: cover() }), allDay("C")]);
    m.setGroup({ id: "A" }, { id: "B" });
    await expect.poll(() => bar(m, "A").classList.contains("in-set")).toBe(true);
    expect(bar(m, "B").classList.contains("in-set")).toBe(true);
    expect(bar(m, "C").classList.contains("in-set")).toBe(false);
    for (const key of ["A", "B"]) {
      const after = getComputedStyle(bar(m, key), "::after");
      expect([key, after.content, parseFloat(after.borderTopWidth) > 0, after.borderTopStyle]).toEqual([key, '""', true, "solid"]);
      expect(after.borderTopColor).toBe(ringColor());
    }
    expect(bar(m, "B").classList.contains("cover")).toBe(true);
    m.select("A");
    await frames(2);
    document.documentElement.dataset.input = "keyboard";
    expect(getComputedStyle(bar(m, "A")).outlineOffset).toBe("1px");
  });

  it("a member named by its occurrence outlines that occurrence's card; a series item without one outlines the current card", async () => {
    const now = today();
    const series = timed("s", now, 600, 60, { title: "Stand-up", rrule: "FREQ=DAILY;COUNT=3", repeatMode: RepeatMode.DUE });
    const m = await mountCalendar(indexedEngine([series, timed("p", now, 720, 60, { title: "Plain" })]), reactiveView({ view: "days", days: 4 }));
    unmount = m.unmount;
    await m.untilQuiet();
    const next = `s/${isoOf(now + 1)}`;
    m.setGroup({ id: "s", occurrence: isoOf(now + 1) }, { id: "p" });
    await expect.poll(() => card(m, next).classList.contains("in-set")).toBe(true);
    expect([...m.el.querySelectorAll<HTMLElement>(".card.in-set")].map((c) => c.dataset.key).sort()).toEqual([next, "p"].sort());
    m.setGroup({ id: "s" }, { id: "p" });
    await expect.poll(() => card(m, "s").classList.contains("in-set")).toBe(true);
    expect([...m.el.querySelectorAll<HTMLElement>(".card.in-set")].map((c) => c.dataset.key).sort()).toEqual(["p", "s"]);
  });
});

// Multi-selection Task 9 (spec §4.2, §6.3; ADR 0023): ⌘ / Shift clicks on cards and bars select several
// tasks, and a date label selects its day, through the app's real selection wired as `Shell` wires it
// (`test/selection-harness.ts`: the focus / press race of Review Focus 1 is real in Chromium and WebKit).
describe("Calendar selection by pointer (multi-select)", () => {
  const mod = { modifiers: ["ControlOrMeta" as const] };
  const shift = { modifiers: ["Shift" as const] };
  const frames = async (n: number) => {
    for (let i = 0; i < n; i++) await new Promise<void>((r) => requestAnimationFrame(() => r()));
  };
  const home = () => weekStartDay(today(), localeWeekStart());
  const open = (m: { el: HTMLElement }, title: string) => m.el.querySelector<HTMLElement>(`[data-task-open][aria-label^="${title},"]`)!;
  const check = (m: { el: HTMLElement }, key: string) => m.el.querySelector<HTMLElement>(`[data-task-item][data-key="${CSS.escape(key)}"] input[type=checkbox]`)!;
  const label = (m: { el: HTMLElement }, day: number) => m.el.querySelector<HTMLElement>(`.date-cell[data-date="${isoOf(day)}"] button`)!;
  const allDay = (id: string, day: number) => task(id, { title: id, scheduleKind: ScheduleKind.ALL_DAY, startDate: isoOf(day), endDate: isoOf(day) });
  /** Three tasks on the first day of the week (a bar, a card and a done card), two on the next, one on the third, none on the fourth. */
  const week = () => {
    const h = home();
    return [
      allDay("X", h),
      timed("a", h, 540, 60, { title: "A" }),
      timed("b", h, 600, 60, { title: "B", status: TaskStatus.DONE }),
      timed("c", h + 1, 540, 60, { title: "C" }),
      timed("d", h + 1, 660, 60, { title: "D" }),
      timed("e", h + 2, 540, 60, { title: "E" }),
    ];
  };
  const mount = async (tasks: ReturnType<typeof timed>[], o: { keys?: boolean; view?: "week" | "days" } = {}) => {
    const view = o.view === "days" ? reactiveView({ view: "days", days: 4 }) : reactiveView({ view: "week" });
    const m = await mountCalendar(indexedEngine(tasks), view, { selection: true, keys: o.keys });
    unmount = m.unmount;
    await m.untilQuiet();
    // The morning's cards on screen, whatever the hour: Playwright scrolls to a card that is not, and its second try puts
    // the card at the right edge, which is another week.
    m.el.scrollTop = 300;
    await m.untilQuiet();
    return m;
  };

  it("⌘-clicks on two cards select both; no editor opens and no ghost or draft appears", async () => {
    const m = await mount(week());
    const run = vi.spyOn(m.commands, "run");
    await userEvent.click(open(m, "A"), mod);
    await userEvent.click(open(m, "C"), mod);
    await frames(2);
    expect(m.selection!.ids()).toEqual(["a", "c*"]);
    expect(m.ui.openEditor).not.toHaveBeenCalled();
    expect(run.mock.calls.filter((c) => c[0] === "task.open" || c[0] === "task.setSchedule" || c[0] === "task.create")).toEqual([]);
    expect(m.el.querySelector(".ghost")).toBeNull();
    expect(m.el.querySelector("[data-draft]")).toBeNull();
    // A bar joins the same way.
    await userEvent.click(open(m, "X"), mod);
    await frames(2);
    expect(m.selection!.ids()).toEqual(["a", "c", "X*"]);
    expect(m.ui.openEditor).not.toHaveBeenCalled();
  });

  it("⌘-click twice leaves the card unselected, and a late focus does not bring it back", async () => {
    const m = await mount(week());
    await userEvent.click(open(m, "A"), mod);
    await userEvent.click(open(m, "A"), mod);
    await frames(3);
    expect(m.selection!.ids()).toEqual([]);
    // Out of a set of two: the toggled-out card stays out and the other keeps the set.
    await userEvent.click(open(m, "A"), mod);
    await userEvent.click(open(m, "C"), mod);
    await userEvent.click(open(m, "C"), mod);
    await frames(3);
    expect(m.selection!.ids()).toEqual(["a*"]);
    // The same for a bar.
    await userEvent.click(open(m, "X"), mod);
    await userEvent.click(open(m, "X"), mod);
    await frames(3);
    expect(m.selection!.ids()).toEqual(["a*"]);
  });

  it("Shift-click on a card or a bar toggles it", async () => {
    const m = await mount(week());
    await userEvent.click(open(m, "A"), shift);
    await userEvent.click(open(m, "C"), shift);
    await userEvent.click(open(m, "X"), shift);
    await frames(2);
    expect(m.selection!.ids()).toEqual(["a", "c", "X*"]);
    await userEvent.click(open(m, "C"), shift);
    await frames(2);
    expect(m.selection!.ids()).toEqual(["a", "X*"]);
    expect(m.ui.openEditor).not.toHaveBeenCalled();
  });

  it("a ⌘-click on a card's or a bar's checkbox only completes: the set is as it was", async () => {
    const m = await mount(week());
    await userEvent.click(open(m, "A"), mod);
    await userEvent.click(open(m, "C"), mod);
    await frames(2);
    await userEvent.click(check(m, "e"), mod);
    await userEvent.click(check(m, "X"), shift);
    await frames(3);
    expect(m.selection!.ids()).toEqual(["a", "c*"]);
    expect(["e", "X"].map((id) => m.engine.tasks.get(id)?.status)).toEqual([TaskStatus.DONE, TaskStatus.DONE]);
    // With nothing selected a ⌘-click on a checkbox selects nothing either.
    m.selection!.selection.set(null);
    await userEvent.click(check(m, "d"), mod);
    await frames(3);
    expect(m.selection!.ids()).toEqual([]);
    expect(m.engine.tasks.get("d")?.status).toBe(TaskStatus.DONE);
  });

  it("a right-click on a card opens its task menu: a member keeps the set and its primary (the set's menu), a card outside it is selected alone (its own menu); no editor opens", async () => {
    const m = await mount(week());
    // The menu's item labels.
    const items = () => [...document.querySelectorAll('[role="menu"] [role^="menuitem"] .label')].map((e) => e.textContent!.trim());
    const has = (label: string) => items().includes(label);
    await userEvent.click(open(m, "A"), mod);
    await userEvent.click(open(m, "C"), mod);
    await frames(2);
    // The calendar's task menu (owner 2026-11-22): a lazy chunk, shown once it has loaded.
    await userEvent.click(open(m, "A"), { button: "right" });
    await expect.poll(() => has("Complete 2 tasks")).toBe(true);
    expect(m.selection!.ids()).toEqual(["a", "c*"]);
    await userEvent.keyboard("{Escape}");
    await expect.poll(items).toEqual([]);
    await userEvent.click(open(m, "D"), { button: "right" });
    await expect.poll(() => has("Rename")).toBe(true);
    expect(has("Won't do")).toBe(true);
    expect(m.selection!.ids()).toEqual(["d*"]);
    await userEvent.keyboard("{Escape}");
    await frames(3);
    expect(m.ui.openEditor).not.toHaveBeenCalled();
  });

  it("a click on a date label selects that day's items (a bar, a card, a done card); the first in reading order is the primary", async () => {
    const m = await mount(week());
    const h = home();
    await userEvent.click(label(m, h));
    await frames(2);
    expect(m.selection!.ids()).toEqual(["X*", "a", "b"]);
    expect(m.ui.openEditor).not.toHaveBeenCalled();
    // Another day replaces it.
    await userEvent.click(label(m, h + 1));
    await frames(2);
    expect(m.selection!.ids()).toEqual(["c*", "d"]);
    // Pressing the label changed nothing else: no draft, no ghost, the label is no gesture.
    expect(m.el.querySelector("[data-draft]")).toBeNull();
    expect(m.el.querySelector(".ghost")).toBeNull();
  });

  it("Shift-click on a later label selects the days from the last clicked one; ⌘-click on a day removes its items, and adds them again", async () => {
    const m = await mount(week());
    const h = home();
    await userEvent.click(label(m, h));
    await userEvent.click(label(m, h + 2), shift);
    await frames(2);
    expect(m.selection!.ids()).toEqual(["X*", "a", "b", "c", "d", "e"]);
    // Shift again from the same anchor: the range is replaced, not grown.
    await userEvent.click(label(m, h + 1), shift);
    await frames(2);
    expect(m.selection!.ids()).toEqual(["X*", "a", "b", "c", "d"]);
    await userEvent.click(label(m, h + 2), shift);
    await userEvent.click(label(m, h + 1), mod);
    await frames(2);
    expect(m.selection!.ids()).toEqual(["X*", "a", "b", "e"]);
    // Not all of the day's items selected: ⌘ adds them.
    await userEvent.click(label(m, h + 1), mod);
    await frames(2);
    expect(m.selection!.ids()).toEqual(["X", "a", "b", "e", "c*", "d"]);
  });

  // Owner bugs (2026-11-19): a single calendar selection made by a click shows no outline (A22), so a ⌘-click
  // with "nothing selected" seemed to do nothing (bug 2), and the next ⌘-click added that invisible item (bug 1).
  describe("what the person sees is what is selected (owner bugs, ADR 0023)", () => {
    /** Whether the item of `key` draws the set's outline (its `::after`, every input mode). */
    const outlined = (m: { el: HTMLElement }, key: string) => {
      const el = m.el.querySelector<HTMLElement>(`[data-task-item][data-key="${CSS.escape(key)}"]`)!;
      return getComputedStyle(el, "::after").content !== "none";
    };
    let stop: (() => void) | undefined;
    afterEach(() => {
      stop?.();
      stop = undefined;
    });

    it("bug 2: with nothing selected, a ⌘-click on a bar (or a card) selects it and outlines it, in pointer mode", async () => {
      stop = trackInputMode();
      const m = await mount(week());
      await userEvent.click(open(m, "X"), mod);
      await frames(3);
      expect(m.selection!.ids()).toEqual(["X*"]);
      expect(outlined(m, "X")).toBe(true);
      // ⌘ again: unselected, the outline gone.
      await userEvent.click(open(m, "X"), mod);
      await frames(3);
      expect(m.selection!.ids()).toEqual([]);
      expect(outlined(m, "X")).toBe(false);
      await userEvent.click(open(m, "A"), shift);
      await frames(3);
      expect(m.selection!.ids()).toEqual(["a*"]);
      expect(outlined(m, "a")).toBe(true);
      // A plain click on it opens the editor and leaves no outline (A22).
      await userEvent.click(open(m, "A"));
      await frames(3);
      expect(m.selection!.ids()).toEqual(["a*"]);
      expect(outlined(m, "a")).toBe(false);
      expect(m.ui.openEditor).toHaveBeenCalledWith(expect.objectContaining({ id: "a" }));
    });

    it("bug 1: a lone item selected by a plain click (no outline) is not added by a ⌘-click: the result is what was clicked", async () => {
      stop = trackInputMode();
      const m = await mount(week());
      await userEvent.click(open(m, "X"));
      await frames(3);
      expect(m.selection!.ids()).toEqual(["X*"]);
      expect(outlined(m, "X")).toBe(false);
      await userEvent.click(open(m, "A"), mod);
      await frames(3);
      expect(m.selection!.ids()).toEqual(["a*"]);
      expect([outlined(m, "X"), outlined(m, "a")]).toEqual([false, true]);
      // ⌘ on the invisible lone item itself selects it visibly (it does not vanish unseen).
      await userEvent.click(open(m, "C"));
      await userEvent.click(open(m, "C"), mod);
      await frames(3);
      expect(m.selection!.ids()).toEqual(["c*"]);
      expect(outlined(m, "c")).toBe(true);
      // A date label with ⌘ over an invisible lone item: the day alone.
      await userEvent.click(open(m, "E"));
      await userEvent.click(label(m, home() + 1), mod);
      await frames(3);
      expect(m.selection!.ids()).toEqual(["c*", "d"]);
    });

    it("a visible lone item still forms a set: one ⌘-clicked (outlined), or one stepped to with j (the keyboard ring)", async () => {
      stop = trackInputMode();
      const m = await mount(week(), { keys: true });
      await userEvent.click(open(m, "X"), mod);
      await userEvent.click(open(m, "A"), mod);
      await frames(3);
      expect(m.selection!.ids()).toEqual(["X", "a*"]);
      expect([outlined(m, "X"), outlined(m, "a")]).toEqual([true, true]);
      // `j` selects with the keyboard (the ring shows); the ⌘-click that follows keeps it.
      m.selection!.selection.set(null);
      open(m, "A").focus();
      await userEvent.keyboard("j");
      await frames(3);
      expect(m.selection!.ids()).toHaveLength(1);
      const stepped = m.selection!.ids()[0]!.replace("*", "");
      expect(document.documentElement.dataset.input).toBe("keyboard");
      await userEvent.click(open(m, "E"), mod);
      await frames(3);
      expect(m.selection!.ids()).toEqual([stepped, "e*"]);
    });
  });

  it("off Apple (ADR 0023's platform rule): Ctrl toggles a card and a day, Win + click is a plain click that opens the editor", async () => {
    // The platform is read where the selection is made and at each click: stub it before mounting.
    const own = ["platform", "userAgentData"] as const;
    for (const k of own) Object.defineProperty(navigator, k, { value: k === "platform" ? "Win32" : undefined, configurable: true });
    try {
      const m = await mount(week());
      const h = home();
      /** A mouse click as the browser sends it, with `mods` (synthetic: a real Ctrl-click on a Mac is the context menu). */
      const tap = async (el: HTMLElement, mods: { ctrlKey?: boolean; metaKey?: boolean }) => {
        const r = el.getBoundingClientRect();
        const at = { bubbles: true, cancelable: true, composed: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, button: 0, ...mods };
        el.dispatchEvent(new PointerEvent("pointerdown", { ...at, pointerId: 1, isPrimary: true, pointerType: "mouse", buttons: 1 }));
        el.dispatchEvent(new PointerEvent("pointerup", { ...at, pointerId: 1, isPrimary: true, pointerType: "mouse", buttons: 0 }));
        el.dispatchEvent(new MouseEvent("click", { ...at, detail: 1 }));
        await frames(3);
      };
      await tap(open(m, "A"), { ctrlKey: true });
      await tap(open(m, "C"), { ctrlKey: true });
      expect(m.selection!.ids()).toEqual(["a", "c*"]);
      expect(m.ui.openEditor).not.toHaveBeenCalled();
      // Ctrl on a date label toggles its day in.
      await tap(label(m, h + 2), { ctrlKey: true });
      expect(m.selection!.ids()).toEqual(["a", "c", "e*"]);
      // The Windows key is no modifier for a click: a plain click selects alone and opens the editor.
      await tap(open(m, "D"), { metaKey: true });
      expect(m.selection!.ids()).toEqual(["d*"]);
      expect(m.ui.openEditor).toHaveBeenCalledWith(expect.objectContaining({ id: "d", mode: "compact" }));
    } finally {
      for (const k of own) delete (navigator as unknown as Record<string, unknown>)[k];
    }
  });

  it("a click on an empty day's label clears the selection; ⌘ on it keeps it", async () => {
    const m = await mount(week());
    const h = home();
    await userEvent.click(label(m, h));
    await frames(2);
    expect(m.selection!.ids()).toHaveLength(3);
    await userEvent.click(label(m, h + 3), mod);
    await frames(2);
    expect(m.selection!.ids()).toHaveLength(3);
    await userEvent.click(label(m, h + 3));
    await frames(2);
    expect(m.selection!.ids()).toEqual([]);
  });

  it("date labels are named for their day, keep the text, are no Tab stops and have a pointer cursor", async () => {
    const m = await mount(week());
    const h = home();
    const b = label(m, h);
    expect(b.tagName).toBe("BUTTON");
    expect(b.getAttribute("aria-label")).toBe(`Select tasks on ${formatDay(dateOfEpochDay(h), "chip")}`);
    expect(b.textContent!.trim()).toBe(formatDay(dateOfEpochDay(h), "header"));
    expect(b.tabIndex).toBe(-1);
    expect(b.hasAttribute("data-selection-own")).toBe(true);
    expect(getComputedStyle(b).cursor).toMatch(/pointer$/); // a drawn hand with the system's behind it
    expect([...m.el.querySelectorAll<HTMLElement>(".date-cell button")].every((x) => x.tabIndex === -1)).toBe(true);
    // The calendar stays one Tab stop: a card (the first one) alone.
    const stops = [...m.el.querySelectorAll<HTMLElement>("button")].filter((x) => x.tabIndex === 0);
    expect(stops).toHaveLength(1);
    expect(stops[0]!.hasAttribute("data-task-open")).toBe(true);
    // Today's number keeps its highlight circle (UX polish 4: the number, not the whole label).
    const todays = m.el.querySelector<HTMLElement>(".date-cell.today .day-num")!;
    expect(getComputedStyle(todays).backgroundColor).not.toBe("rgba(0, 0, 0, 0)");
  });

  it("a series' current card day-picked, then ⌘-clicked, leaves the set (no second identity from the key); an upcoming card is its own item", async () => {
    const now = today();
    const series = timed("s", now, 600, 60, { title: "Stand-up", rrule: "FREQ=DAILY;COUNT=3", repeatMode: RepeatMode.DUE });
    const m = await mount([series, timed("p", now, 720, 60, { title: "Plain" })], { view: "days" });
    await userEvent.click(label(m, now));
    await frames(2);
    expect(m.selection!.ids()).toEqual([`s@${isoOf(now)}*`, "p"]);
    await userEvent.click(open(m, "Stand-up"), mod);
    await frames(3);
    expect(m.selection!.ids()).toEqual(["p*"]);
    // Tomorrow's faded occurrence is picked with its own occurrence, and ⌘-clicked it leaves too.
    await userEvent.click(label(m, now + 1));
    await frames(2);
    expect(m.selection!.ids()).toEqual([`s@${isoOf(now + 1)}*`]);
    await userEvent.click(label(m, now), mod);
    await frames(2);
    expect(m.selection!.ids()).toEqual([`s@${isoOf(now + 1)}`, `s@${isoOf(now)}*`, "p"]);
    const upcoming = m.el.querySelector<HTMLElement>(`[data-task-open][data-occurrence="${isoOf(now + 1)}"]`)!;
    await userEvent.click(upcoming, mod);
    await frames(3);
    expect(m.selection!.ids()).toEqual([`s@${isoOf(now)}*`, "p"]);
  });

  it("shift+j and shift+k extend the set over calendar cards, the stepped card focused and primary", async () => {
    const m = await mount(week(), { keys: true });
    await userEvent.click(open(m, "A"));
    await frames(2);
    expect(m.selection!.ids()).toEqual(["a*"]);
    await userEvent.keyboard("{Shift>}j{/Shift}");
    await frames(2);
    expect(m.selection!.ids()).toEqual(["a", "b*"]);
    expect(document.activeElement).toBe(open(m, "B"));
    await userEvent.keyboard("{Shift>}j{/Shift}");
    await frames(2);
    expect(m.selection!.ids()).toEqual(["a", "b", "c*"]);
    await userEvent.keyboard("{Shift>}k{/Shift}");
    await frames(2);
    expect(m.selection!.ids()).toEqual(["a", "b*", "c"]);
    // A plain j collapses to one and steps.
    await userEvent.keyboard("j");
    await frames(2);
    expect(m.selection!.ids()).toEqual(["c*"]);
  });
});

// Motto 2026-11-20: in the app's top bar the toolbar takes a `center` (the motto line), a grid of three
// cells, so the centre sits in the toolbar's middle when there is room and shrinks (ellipsised) before the
// month or the controls move.
