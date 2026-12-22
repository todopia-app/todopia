import { jsWork } from "../../../test/js-work";
import { describe, expect, it } from "vitest";
import { epochDayOfIso } from "../core/time";
import { nextDate, parseRule } from "./recurrence";

// The worst rule: yearly on 29 February every 4 years. On a phase with no leap year (2025 + 4k) every call walks the
// full 1 000 periods before it gives up; the realistic one crosses 2100 (no leap year).
describe("nextDate's work", () => {
  it("is small per period, in the worst rule too", () => {
    const rule = parseRule("FREQ=YEARLY;INTERVAL=4;BYMONTHDAY=29;BYMONTH=2")!;
    const never = epochDayOfIso("2025-03-01")!;
    const from = epochDayOfIso("2092-02-29")!;
    const after = epochDayOfIso("2096-02-29")!;
    expect(nextDate(rule, never, never)).toBeUndefined();
    expect(nextDate(rule, from, after)).toBe(epochDayOfIso("2104-02-29"));
    expect.soft(jsWork(() => nextDate(rule, never, never)), "gives up after 1 000 periods").toBeLessThanOrEqual(5_000);
    expect.soft(jsWork(() => nextDate(rule, from, after)), "across 2100").toBeLessThanOrEqual(50);
  });
});
