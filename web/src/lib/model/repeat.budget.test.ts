import { describe, expect, it } from "vitest";
import { epochDayOfIso } from "../core/time";
import { repeating } from "../../../test/sync-fixtures";
import { futureOccurrences, seriesOf, type Series } from "./repeat";

// Budget of M5b spec §11.2: `futureOccurrences` for 200 series over a 21-day window <= 2 ms p95 (the
// calendar's 21 rendered days). The mix: 40 daily (some every 2 or 3 days), 80 weekly (one to five
// days, some every 2 weeks, some with exdates or COUNT), 40 monthly (day, last day, n-th weekday), 40
// yearly; anchors up to a year before the window, so the steppers align across many periods.
// Real timers; the numbers are printed so they can be reported.
const p = (times: number[]) => {
  times.sort((a, b) => a - b);
  return { p50: times[Math.floor(times.length / 2)]!, p95: times[Math.floor(times.length * 0.95)]!, max: times.at(-1)! };
};

const RULES = [
  "FREQ=DAILY",
  "FREQ=DAILY;INTERVAL=3",
  "FREQ=WEEKLY;BYDAY=MO",
  "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR",
  "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH",
  "FREQ=WEEKLY;BYDAY=TU,TH;COUNT=200",
  "FREQ=MONTHLY;BYMONTHDAY=16",
  "FREQ=MONTHLY;BYMONTHDAY=-1",
  "FREQ=MONTHLY;BYDAY=3MO",
  "FREQ=YEARLY;BYMONTHDAY=16;BYMONTH=11",
];

describe("futureOccurrences budget", () => {
  it("200 series × 21 days <= 2 ms p95 (500 samples)", () => {
    const from = epochDayOfIso("2026-11-16")!;
    const series: Series[] = [];
    for (let i = 0; i < 200; i++) {
      const start = new Date(Date.UTC(2025, 10, 16) + (i % 365) * 86_400_000).toISOString().slice(0, 10);
      const exdates = i % 7 === 0 ? ["2026-11-24", "2026-12-01"] : [];
      series.push(seriesOf(repeating(`s${i}`, RULES[i % RULES.length]!, start, { exdates }))!);
    }
    expect(series.every((s) => s !== undefined)).toBe(true);
    let sink = 0;
    for (const s of series) sink += futureOccurrences(s, from, from + 20).length;
    expect(sink).toBeGreaterThan(200); // the window holds occurrences of most series
    const times: number[] = [];
    for (let n = 0; n < 500; n++) {
      const t0 = performance.now();
      for (const s of series) sink += futureOccurrences(s, from, from + 20).length;
      times.push(performance.now() - t0);
    }
    const { p50, p95, max } = p(times);
    console.log(`[budget] futureOccurrences 200 series x 21 days: p50=${p50.toFixed(3)} ms p95=${p95.toFixed(3)} ms max=${max.toFixed(3)} ms (${sink})`);
    expect(p95).toBeLessThanOrEqual(2);
  });
});
