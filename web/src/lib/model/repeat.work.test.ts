import { jsWork } from "../../../test/js-work";
import { describe, expect, it } from "vitest";
import { epochDayOfIso } from "../core/time";
import { repeating } from "../../../test/sync-fixtures";
import { futureOccurrences, seriesOf, type Series } from "./repeat";

// 200 series over the calendar's 21 rendered days: 40 daily (some every 3 days), 80 weekly (one to five days, some every 2
// weeks, some with exdates or COUNT), 40 monthly, 40 yearly; anchors up to a year back, so the steppers align across
// many periods.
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

describe("futureOccurrences' work", () => {
  it("is small for 200 series × 21 days", () => {
    const from = epochDayOfIso("2026-11-16")!;
    const series: Series[] = [];
    for (let i = 0; i < 200; i++) {
      const start = new Date(Date.UTC(2025, 10, 16) + (i % 365) * 86_400_000).toISOString().slice(0, 10);
      const exdates = i % 7 === 0 ? ["2026-11-24", "2026-12-01"] : [];
      series.push(seriesOf(repeating(`s${i}`, RULES[i % RULES.length]!, start, { exdates }))!);
    }
    let found = 0;
    const read = () => {
      found = 0;
      for (const s of series) found += futureOccurrences(s, from, from + 20).length;
    };
    read();
    expect(found).toBeGreaterThan(200); // the window holds occurrences of most series
    expect(jsWork(read)).toBeLessThanOrEqual(27_000);
  });
});
