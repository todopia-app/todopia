import { describe, expect, it } from "vitest";
import { isoOfEpochDay, epochDayOfIso } from "../core/time";
import { goal } from "../../../test/sync-fixtures";
import { goalNumbers } from "./goal-math";

// Goals plan Task 5 budget: `goalNumbers` over 1,000 check-ins <= 1 ms p95 (1 000 samples). Real timers.
describe("goalNumbers budget", () => {
  it("1,000 check-ins <= 1 ms p95", () => {
    const start = epochDayOfIso("2023-01-01")!;
    const g = goal("g", { startValue: 0, startDate: "2023-01-01", targetValue: 100000, deadline: "2027-12-31", milestones: [10000, 25000, 50000] });
    const pts = Array.from({ length: 1000 }, (_, i) => ({ date: isoOfEpochDay(start + i), value: i * 40 }));
    const today = isoOfEpochDay(start + 1000);
    const times: number[] = [];
    let sink = 0;
    for (let s = 0; s < 1000; s++) {
      const t0 = performance.now();
      sink += goalNumbers(g, pts, today).current;
      times.push(performance.now() - t0);
    }
    times.sort((a, b) => a - b);
    const p95 = times[Math.floor(times.length * 0.95)]!;
    console.log(`[budget] goalNumbers 1,000 check-ins: p50=${times[500]!.toFixed(4)} ms p95=${p95.toFixed(4)} ms max=${times.at(-1)!.toFixed(4)} ms (${sink > 0})`);
    expect(p95).toBeLessThanOrEqual(1);
  });
});
