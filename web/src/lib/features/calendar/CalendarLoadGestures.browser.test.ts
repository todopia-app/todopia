import { afterEach, describe, expect, it } from "vitest";
import { loadDuplicate, type SelectionItem } from "../../commands";
import { indexedEngine, mountCalendar, reactiveView, seedDays, today } from "../../../../test/calendar-harness";
import { loadBand } from "./band-chunk";
import { CHROMIUM, expectNight, named, NIGHTS, pressable, pressAt, seedBars, seedEvents, watch, withNight } from "../../../../test/calendar-load";
import { nextFrame } from "../../../../test/ribbon-harness";

// The calendar under load (`CalendarLoad.browser.test.ts` says what is counted): its drags, its width, its night.

let unmount: (() => void) | undefined;
afterEach(() => {
  unmount?.();
  unmount = undefined;
});

describe("a change of width (ADR 0075)", () => {
  for (const night of NIGHTS) {
    it.runIf(CHROMIUM)(named("10 cards and 6 all-day bars a day: a width that changes every frame mounts no day and touches no card", night), async () => {
      const now = today();
      const engine = indexedEngine([...seedDays(now - 30, now + 30, 10), ...seedBars(now - 30, now + 30, 6)]);
      const m = await mountCalendar(engine, reactiveView({ view: "week" }), await withNight(engine, night));
      unmount = m.unmount;
      await m.untilQuiet();
      expectNight(m.el, night);
      const left = m.leftDate();
      const stop = watch(m.el);
      for (const step of [-5, 5])
        for (let i = 0; i < 40; i++) {
          m.host.style.width = `${parseFloat(m.host.style.width) + step}px`;
          await nextFrame();
        }
      await m.untilQuiet();
      expect(m.leftDate()).toBe(left);
      expect(stop()).toEqual({ days: 0, touched: [] });
    });
  }
});

describe("a drag among external events (spec 2026-11-27 §10)", () => {
  // A card dragged 2 days right and 3 hours down in 30 steps with 37 events a day beside 10 cards.
  for (const night of NIGHTS) {
    it.runIf(CHROMIUM)(named("a card dragged with 6 000 events in the store touches no other card and writes once", night), async () => {
      const now = today();
      const engine = indexedEngine(seedDays(now - 80, now + 80, 10), seedEvents(now - 80, now + 80, 37));
      const m = await mountCalendar(engine, reactiveView({ view: "week" }), await withNight(engine, night));
      unmount = m.unmount;
      await m.untilQuiet();
      expectNight(m.el, night);
      m.el.scrollTop = 0;
      await m.untilQuiet();
      const card = [...m.el.querySelectorAll<HTMLElement>(".day[data-date] [data-task-item]")].find((c) => {
        const r = c.getBoundingClientRect();
        return r.top > 120 && r.bottom < 600 && r.left > 60 && pressable(c);
      })!;
      const { x: x0, y: y0 } = pressAt(card);
      const ev = (type: string, x: number, y: number) =>
        new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, pointerId: 1, isPrimary: true, pointerType: "mouse", button: type === "pointermove" ? -1 : 0, buttons: type === "pointerup" ? 0 : 1, clientX: x, clientY: y });
      (document.elementFromPoint(x0, y0) ?? document.body).dispatchEvent(ev("pointerdown", x0, y0));
      document.body.dispatchEvent(ev("pointermove", x0 + 8, y0));
      await nextFrame();
      const colW = m.el.querySelector(".date-cell")!.getBoundingClientRect().width;
      const writes = engine.calls.length;
      const stop = watch(m.el, card.closest(".card")!);
      let x = x0;
      let y = y0;
      for (let i = 1; i <= 30; i++) {
        x = x0 + (2 * colW * i) / 30;
        y = y0 + (180 * i) / 30 + (i % 2);
        document.body.dispatchEvent(ev("pointermove", x, y));
        await nextFrame();
      }
      const { days, touched } = stop();
      expect(engine.calls.length).toBe(writes);
      document.body.dispatchEvent(ev("pointerup", x, y));
      expect(engine.calls.length).toBe(writes + 1);
      expect(touched).toEqual([]);
      expect(days).toBe(0);
    });
  }
});

describe("a drag held on the strip (hide the night, spec 2026-11-30 §5, §10)", () => {
  // A card dragged onto a collapsed strip and held there opens the night under the held gesture (`ribbon.showAxis`): the
  // rendered window is placed again on the open axis, once, and the gesture goes on through the open night.
  it.runIf(CHROMIUM)("it opens the night under the gesture, mounts no day again, and the release writes once", async () => {
    const now = today();
    const engine = indexedEngine(seedDays(now - 80, now + 80, 10), seedEvents(now - 80, now + 80, 37));
    const m = await mountCalendar(engine, reactiveView({ view: "week" }), await withNight(engine, true));
    unmount = m.unmount;
    await m.untilQuiet();
    expectNight(m.el, true);
    m.el.scrollTop = 0;
    await m.untilQuiet();
    const body = m.el.querySelector<HTMLElement>(".body")!;
    const strip = m.el.querySelector<HTMLElement>('[data-night-strip][data-piece="0"]')!.getBoundingClientRect();
    const card = [...m.el.querySelectorAll<HTMLElement>(".day[data-date] [data-task-item]")].find((c) => {
      const r = c.getBoundingClientRect();
      return r.top > strip.bottom + 120 && r.bottom < 600 && r.left > 60 && pressable(c);
    })!;
    const { x: x0, y: y0 } = pressAt(card);
    const ev = (type: string, x: number, y: number) =>
      new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, pointerId: 1, isPrimary: true, pointerType: "mouse", button: type === "pointermove" ? -1 : 0, buttons: type === "pointerup" ? 0 : 1, clientX: x, clientY: y });
    (document.elementFromPoint(x0, y0) ?? document.body).dispatchEvent(ev("pointerdown", x0, y0));
    document.body.dispatchEvent(ev("pointermove", x0 + 8, y0));
    await nextFrame();
    const writes = engine.calls.length;
    const yStrip = strip.top + strip.height / 2;
    const stop = watch(m.el);
    let x = x0;
    let y = y0;
    for (let i = 1; i <= 30; i++) {
      y = y0 + ((yStrip - y0) * i) / 30;
      document.body.dispatchEvent(ev("pointermove", x, y));
      await nextFrame();
    }
    const holdFrom = performance.now();
    let opened = -1;
    for (let i = 0; opened < 0 || i < opened + 10; i++) {
      document.body.dispatchEvent(ev("pointermove", x, yStrip + (i % 2)));
      await nextFrame();
      if (opened < 0 && !body.classList.contains("night")) opened = i;
      expect(performance.now() - holdFrom).toBeLessThan(5000);
    }
    for (let i = 1; i <= 30; i++) {
      x = x0 + 4 * i;
      y = yStrip + 6 * i;
      document.body.dispatchEvent(ev("pointermove", x, y));
      await nextFrame();
    }
    expect(stop().days).toBe(0);
    expect(engine.calls.length).toBe(writes);
    document.body.dispatchEvent(ev("pointerup", x, y));
    expect(engine.calls.length).toBe(writes + 1);
  });
});

describe("the night opened and collapsed (owner 2026-11-30: the motion adds no work)", () => {
  // The axis switches at once; the unfold mask and the strip's settle after it are compositor-only transforms.
  it.runIf(CHROMIUM)("10 cards and 37 events a day: the cards change with the switch, and not while it moves", async () => {
    const now = today();
    const engine = indexedEngine(seedDays(now - 80, now + 80, 10), seedEvents(now - 80, now + 80, 37));
    const view = reactiveView({ view: "week" });
    const m = await mountCalendar(engine, view, await withNight(engine, true));
    unmount = m.unmount;
    await m.untilQuiet();
    expectNight(m.el, true);
    m.el.scrollTop = 0;
    await m.untilQuiet();
    const run = async (open: boolean) => {
      view.setNightOpen(open);
      await nextFrame();
      await nextFrame();
      const stop = watch(m.el);
      for (let i = 0; i < 24; i++) await nextFrame(); // past the ~200 ms motion
      expect(stop()).toEqual({ days: 0, touched: [] });
    };
    await run(true);
    expect(m.el.querySelector(".body")!.classList.contains("night")).toBe(false);
    await m.untilQuiet();
    await run(false);
    expect(m.el.querySelector("[data-night-strip][data-folding]")).not.toBeNull();
  });
});

describe("a group drag (multi-selection §10)", () => {
  // 20 cards a day, 50 of the visible week's selected; a member is dragged by its body in 30 steps, 2 days right and 3
  // hours down, a 1 px wobble so every step is a move.
  for (const night of NIGHTS) {
    it.runIf(CHROMIUM)(named("50 selected cards in view: no card is touched while they move, one write on the release; again with ⌥ held (a copy)", night), async () => {
      // `app` preloads the band chunk (the group ghosts) and the copy step (duplicate tasks, F3) at idle.
      await loadBand();
      await loadDuplicate();
      // Duplicate tasks spec §11: the same drag once more in copy mode (`Alt` on every pointer event), written once by `task.duplicate`.
      for (const altKey of [false, true]) {
        const now = today();
        const view = reactiveView({ view: "week" });
        // With the night hidden more than a quarter of each day's cards lie in it and the rest share the view with the strip: 22 a day
        // keep 50 of them in view (20 left 49 on some weeks).
        const engine = indexedEngine(seedDays(now - 30, now + 30, night ? 22 : 20));
        const m = await mountCalendar(engine, view, { selection: true, ...(await withNight(engine, night)) });
        unmount = m.unmount;
        await m.untilQuiet();
        expectNight(m.el, night);
        m.el.scrollTop = 0;
        await m.untilQuiet();
        // In view: inside the ribbon's box (a cascade's first card runs to its day's right inset, UX polish 2026-11-19).
        const box = m.el.getBoundingClientRect();
        const cards = [...m.el.querySelectorAll<HTMLElement>(".day[data-date] [data-task-item]")].filter((c) => {
          const r = c.getBoundingClientRect();
          return r.top > 120 && r.bottom < 860 && r.left > 60 && r.right <= box.right;
        });
        expect(cards.length).toBeGreaterThanOrEqual(50);
        const lead = cards.find(pressable)!;
        const members = [lead, ...cards.filter((c) => c !== lead)].slice(0, 50);
        const items: SelectionItem[] = members.map((c) => ({ id: c.querySelector<HTMLElement>("[data-task-id]")!.dataset.taskId!, surface: "calendar" }));
        m.selection!.selection.selectMany(items, { add: false });
        await m.untilQuiet();
        const { x: x0, y: y0 } = pressAt(lead);
        const ev = (type: string, x: number, y: number) =>
          new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, pointerId: 1, isPrimary: true, pointerType: "mouse", button: type === "pointermove" ? -1 : 0, buttons: type === "pointerup" ? 0 : 1, clientX: x, clientY: y, altKey });
        (document.elementFromPoint(x0, y0) ?? document.body).dispatchEvent(ev("pointerdown", x0, y0));
        document.body.dispatchEvent(ev("pointermove", x0 + 8, y0));
        await nextFrame();
        expect(document.querySelectorAll(".ribbon [data-group-ghost] .box").length).toBe(50);
        expect(document.querySelectorAll(".ribbon [data-group-ghost] [data-ghost-count]").length).toBe(altKey ? 1 : 0);
        const colW = m.el.querySelector(".date-cell")!.getBoundingClientRect().width;
        const writes = engine.calls.length;
        const stop = watch(m.el);
        let x = x0;
        let y = y0;
        for (let i = 1; i <= 30; i++) {
          x = x0 + (2 * colW * i) / 30;
          y = y0 + (180 * i) / 30 + (i % 2);
          document.body.dispatchEvent(ev("pointermove", x, y));
          await nextFrame();
        }
        expect(stop()).toEqual({ days: 0, touched: [] });
        expect(engine.calls.length).toBe(writes);
        document.body.dispatchEvent(ev("pointerup", x, y));
        // The move writes in the release's own task; a copy one microtask after its run (the copy step's chunk is loaded).
        if (altKey) await expect.poll(() => engine.calls.length).toBe(writes + 1);
        else expect(engine.calls.length).toBe(writes + 1);
        unmount();
        unmount = undefined;
      }
    });
  }
});
