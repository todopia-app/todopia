import { afterEach, describe, expect, it } from "vitest";
import "../../ui/tokens.css";
import { epochDayOf, isoOfEpochDay, parseIsoDate } from "../../core/time";
import { indexedEngine, mountCalendar, reactiveView } from "../../../../test/calendar-harness";

// A width change (the sidebar's resize, a window's) under the ribbon (owner 2026-12-15: the calendar shook while the
// sidebar was dragged; ADR 0075). With whole-px columns the gutter took the px left over, so each px of width slid every
// day a px and every `days` px threw them back by `days − 1` px. The days now share the width exactly: the left day
// stays at the gutter's edge and each day only narrows or widens with the width.

let unmount: (() => void) | undefined;
afterEach(() => {
  unmount?.();
  unmount = undefined;
});

const frame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));

describe("ribbon under a width change (ADR 0075)", () => {
  it("a px at a time, the left day stays at the gutter's edge, the days fill the width, and none moves back", async () => {
    const view = reactiveView({ view: "week" });
    const m = await mountCalendar(indexedEngine([]), view);
    unmount = m.unmount;
    await m.untilQuiet();
    const host = m.host;
    const left = m.leftDate();
    expect(left).toBeDefined();
    const gutter = () => parseFloat(m.el.style.getPropertyValue("--gutter-w"));
    /** The left edges of the days on screen, px from the ribbon's left edge, and the right edge of the last one. */
    const edges = () => {
      const box = m.el.getBoundingClientRect();
      const cells = [...m.el.querySelectorAll<HTMLElement>(".date-cell[data-date]")]
        .map((c) => c.getBoundingClientRect())
        .filter((r) => r.right > box.left + gutter() + 1 && r.left < box.right - 1)
        .sort((a, b) => a.left - b.left);
      return { lefts: cells.map((r) => r.left - box.left), right: cells.at(-1)!.right - box.left, width: box.width, count: cells.length };
    };
    const start = parseFloat(host.style.width);
    let prev = edges();
    for (const step of [-1, 1]) {
      for (let i = 0; i < 40; i++) {
        host.style.width = `${parseFloat(host.style.width) + step}px`;
        // The ribbon's ResizeObserver runs after this frame's animation callbacks: read the frame after it.
        await frame();
        await frame();
        const now = edges();
        const at = `width ${host.style.width}`;
        expect(now.count, at).toBe(7);
        expect(now.lefts[0], at).toBeCloseTo(gutter(), 0);
        expect(Math.abs(now.right - now.width), at).toBeLessThan(1);
        // Narrower: no day moves right; wider: none moves left.
        for (let k = 1; k < 7; k++) expect((now.lefts[k]! - prev.lefts[k]!) * step, `${at}, day ${k}`).toBeGreaterThanOrEqual(-0.01);
        expect(m.leftDate(), at).toBe(left);
        prev = now;
      }
    }
    expect(parseFloat(host.style.width)).toBe(start);
    await m.untilQuiet();
    expect(m.leftDate()).toBe(left);
  });

  it("after a jump to a far day, the day stays (the panel hidden, the side menu unfolded)", async () => {
    const m = await mountCalendar(indexedEngine([]), reactiveView({ view: "week" }));
    unmount = m.unmount;
    await m.untilQuiet();
    const far = { day: epochDayOf(parseIsoDate(m.leftDate()!)) + 301 };
    m.commands.run("calendar.goToDate", far);
    await m.untilQuiet();
    const left = m.leftDate();
    expect(left!.slice(0, 7)).not.toBe(isoOfEpochDay(far.day - 301).slice(0, 7));
    m.host.style.width = `${parseFloat(m.host.style.width) - 64}px`;
    await frame();
    await frame();
    await m.untilQuiet();
    expect(m.leftDate()).toBe(left);
  });

  it("a width that changes in the middle of a jump loses none of the steps (→ while the side menu unfolds)", async () => {
    const m = await mountCalendar(indexedEngine([]), reactiveView({ view: "week" }));
    unmount = m.unmount;
    await m.untilQuiet();
    const start = epochDayOf(parseIsoDate(m.leftDate()!));
    for (let i = 0; i < 3; i++) m.commands.run("calendar.next");
    await frame();
    for (let i = 0; i < 8; i++) {
      m.host.style.width = `${parseFloat(m.host.style.width) - 8}px`;
      await frame();
    }
    await expect.poll(() => m.leftDate()).toBe(isoOfEpochDay(start + 21));
    // The run has ended there: the next step starts from that week.
    await new Promise((r) => setTimeout(r, 400));
    m.commands.run("calendar.next");
    await expect.poll(() => m.leftDate(), { timeout: 3000 }).toBe(isoOfEpochDay(start + 28));
  });
});
