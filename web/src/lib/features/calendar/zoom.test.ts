import { describe, expect, it } from "vitest";
import { axisOf, IDENTITY, minuteAt, STRIP_PX, yAt } from "../../model/time-axis";
import { anchoredScrollTop } from "./zoom.svelte";

// The zoom's anchor (`anchoredScrollTop`): the minute under the pointer stays where it is, through
// the time axis when a night is collapsed (spec 2026-11-30 §3.2, §8 case 11).

const AXIS_TOP = 110; // the sticky rows above minute 0
const shut = axisOf({ hidden: true, start: 60, end: 420 }, false);

/** The client offset (px below the scroller's top) of minute `m` at `scrollTop`. */
const offsetOf = (axis: typeof shut, m: number, px: number, scrollTop: number) => AXIS_TOP + yAt(axis, m, px) - scrollTop;

describe("anchoredScrollTop", () => {
  it("off: the linear anchor, with or without the identity axis", () => {
    const top = anchoredScrollTop(300, 500, AXIS_TOP, 1, 2);
    expect(top).toBe(AXIS_TOP + (300 + 500 - AXIS_TOP) * 2 - 500);
    expect(anchoredScrollTop(300, 500, AXIS_TOP, 1, 2, IDENTITY)).toBe(top);
    expect(anchoredScrollTop(300, 500, AXIS_TOP, 1, 2, axisOf({ hidden: true, start: 60, end: 420 }, true))).toBe(top);
  });

  it.each([
    ["below the strip", 900],
    ["above the strip", 30],
  ])("a pointer %s keeps its minute", (_, minute) => {
    const offset = 400;
    const scrollTop = AXIS_TOP + yAt(shut, minute, 1) - offset;
    for (const to of [0.8, 1.5, 3]) {
      const next = anchoredScrollTop(scrollTop, offset, AXIS_TOP, 1, to, shut);
      expect(minuteAt(shut, next + offset - AXIS_TOP, to).minute).toBeCloseTo(minute, 6);
    }
  });

  it("a pointer on the strip keeps the strip under it: strip px do not scale", () => {
    const offset = 300;
    const into = STRIP_PX / 3; // px below the strip's top
    const scrollTop = AXIS_TOP + yAt(shut, 60, 1) + into - offset;
    for (const to of [0.8, 1.5, 3]) {
      const next = anchoredScrollTop(scrollTop, offset, AXIS_TOP, 1, to, shut);
      expect(offsetOf(shut, 60, to, next) + into).toBeCloseTo(offset, 6);
    }
  });
});
