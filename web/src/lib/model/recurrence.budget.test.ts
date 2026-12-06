import { describe, expect, it } from "vitest";
import { epochDayOfIso } from "../core/time";
import { nextDate, parseRule } from "./recurrence";

// Budget of M5b spec §11.2: `nextDate` in its worst case, yearly on 29 February every 4 years,
// <= 1 ms p95 per 100 calls. The worst anchor is on a phase with no leap year (2025 + 4k), so every
// call walks the full 1 000 periods before it gives up; the realistic one crosses 2100 (skipped).
// Real timers; the numbers are printed so they can be reported.
const p = (times: number[]) => {
  times.sort((a, b) => a - b);
  return { p50: times[Math.floor(times.length / 2)]!, p95: times[Math.floor(times.length * 0.95)]!, max: times.at(-1)! };
};

describe("nextDate budget", () => {
  it("yearly 29 Feb, interval 4: 100 calls <= 1 ms p95 (1 000 samples)", () => {
    const rule = parseRule("FREQ=YEARLY;INTERVAL=4;BYMONTHDAY=29;BYMONTH=2")!;
    const cases = [
      { anchor: epochDayOfIso("2025-03-01")!, want: undefined },
      { anchor: epochDayOfIso("2092-02-29")!, want: epochDayOfIso("2104-02-29")! },
    ];
    for (const { anchor, want } of cases) {
      const after = want === undefined ? anchor : epochDayOfIso("2096-02-29")!;
      expect(nextDate(rule, anchor, after)).toBe(want);
      const times: number[] = [];
      let sink = 0;
      for (let s = 0; s < 1000; s++) {
        const t0 = performance.now();
        for (let i = 0; i < 100; i++) sink += nextDate(rule, anchor, after + (i & 1)) ?? 1;
        times.push(performance.now() - t0);
      }
      const { p50, p95, max } = p(times);
      const kind = want === undefined ? "gives up (1 000 periods)" : "across 2100";
      console.log(`[budget] nextDate yearly 29 Feb /4 ${kind}, 100 calls: p50=${p50.toFixed(3)} ms p95=${p95.toFixed(3)} ms max=${max.toFixed(3)} ms (${sink > 0})`);
      expect(p95).toBeLessThanOrEqual(1);
    }
  });
});
