import { afterEach, describe, expect, it } from "vitest";
import "../../ui/tokens.css";
import { ScheduleKind } from "../../core/pb/todopia/sync/v1/entities_pb";
import { colWOf, indexedEngine, isoOf, mountCalendar, reactiveView, today } from "../../../../test/calendar-harness";
import { task } from "../../../../test/sync-fixtures";
import type { Task } from "../../sync";

// The header's lanes under a scroll (owner 2026-12-15: bars appeared and vanished as the ribbon scrolled; ADR 0075):
// packed from the rendered window, a bar's lane depended on the bars of the days off screen to the left, so every rest
// after a scroll repacked the bars on screen, some into the lanes the collapsed header hides and others out of them.
// Packed from where its bars' chain begins, a bar has one lane wherever the ribbon is.

let unmount: (() => void) | undefined;
afterEach(() => {
  unmount?.();
  unmount = undefined;
});

/** 0–6 all-day bars a day over `from` … `to`, a third of them 2–6 days long (a seeded generator: the same each run). */
function denseBars(from: number, to: number): Task[] {
  let seed = 7;
  const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const out: Task[] = [];
  for (let d = from; d <= to; d++) {
    for (let k = Math.floor(rand() * 7); k > 0; k--) {
      const end = d + (rand() < 0.33 ? 1 + Math.floor(rand() * 5) : 0);
      const id = `b${out.length}`;
      out.push(task(id, { title: id, scheduleKind: ScheduleKind.ALL_DAY, startDate: isoOf(d), endDate: isoOf(end) }));
    }
  }
  return out;
}

const frame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));

describe("header lanes while the ribbon scrolls (ADR 0075)", () => {
  it("every bar keeps one lane through day steps, a free scroll and every rest after them", async () => {
    const t0 = today();
    const view = reactiveView({ view: "days", days: 7, headerLanes: 4 });
    const m = await mountCalendar(indexedEngine(denseBars(t0 - 40, t0 + 40)), view);
    unmount = m.unmount;
    await m.untilQuiet();
    const colW = colWOf(m.el);
    const lanes = new Map<string, string>();
    let checked = 0;
    /** Every rendered bar's lane against the one it had when first seen. */
    const check = (when: string) => {
      for (const bar of m.el.querySelectorAll<HTMLElement>(".bar[data-key]")) {
        const key = bar.dataset.key!;
        const lane = bar.style.getPropertyValue("--lane");
        const was = lanes.get(key);
        if (was === undefined) lanes.set(key, lane);
        else {
          expect(lane, `${key} ${when}`).toBe(was);
          checked++;
        }
      }
    };
    check("at the start");
    // A day at a time, right then back, resting after each.
    for (const by of [1, 1, 1, 1, -1, -1, -1, -1, -1, -1]) {
      m.el.scrollBy({ left: by * colW, behavior: "instant" });
      await m.untilQuiet();
      check(`after a day ${by > 0 ? "right" : "left"}, at ${m.leftDate()}`);
    }
    // A trackpad-like scroll that ends between two day edges (the rest settles it), each frame checked.
    for (let i = 0; i < 24; i++) {
      m.el.scrollLeft += i < 12 ? 0.4 * colW : -0.27 * colW;
      await frame();
      check(`in a free scroll, frame ${i}`);
    }
    await m.untilQuiet();
    check(`after the free scroll, at ${m.leftDate()}`);
    // A week each way.
    for (const by of [1, -1, -1]) {
      view.scrollTo({ by });
      await m.untilQuiet();
      check(`after a week ${by > 0 ? "on" : "back"}, at ${m.leftDate()}`);
    }
    expect(checked).toBeGreaterThan(500);
  });
});
