import { describe, expect, it } from "vitest";
import { epochDayOfIso } from "../../lib/core/time";
import { DEMO_DAY_MIN_PX, demoOpenOn, demoView } from "./view";

// A Thursday and the Monday of its week.
const thursday = epochDayOfIso("2026-11-26")!;
const monday = epochDayOfIso("2026-11-23")!;

describe("demoView", () => {
  it("shows a whole week only where seven days stay readable, fewer days on narrower frames", () => {
    expect(demoView(1920)).toEqual({ view: "week" });
    const at = (w: number) => {
      const v = demoView(w);
      return v.view === "week" ? 7 : v.days;
    };
    for (const w of [800, 1024, 1280, 1440, 1600, 1920, 2560]) {
      const n = at(w);
      expect(n).toBeGreaterThanOrEqual(2);
      expect(n).toBeLessThanOrEqual(7);
      // Each day column is at least the readable width (the sidebar and the hour gutter beside them).
      if (n > 2) expect((w - 320 - 64) / n).toBeGreaterThanOrEqual(DEMO_DAY_MIN_PX);
    }
    expect(at(1024)).toBeLessThan(at(1440));
  });

  it("keeps a phone on three days", () => {
    expect(demoView(375)).toEqual({ view: "days", days: 3 });
  });
});

describe("demoOpenOn", () => {
  it("opens on the week's Monday while today is in view, else puts today at the right edge", () => {
    expect(demoOpenOn(thursday, 5, 1280)).toBe(monday);
    expect(demoOpenOn(thursday, 4, 1100)).toBe(monday);
    expect(demoOpenOn(thursday, 3, 1024)).toBe(thursday - 2);
    expect(demoOpenOn(monday, 2, 800)).toBe(monday);
  });

  it("opens a phone on today", () => {
    expect(demoOpenOn(thursday, 3, 375)).toBe(thursday);
  });
});
