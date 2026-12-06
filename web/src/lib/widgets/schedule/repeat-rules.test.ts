import { describe, expect, it } from "vitest";
import { formatRule, parseRule, type Rule } from "../../model/recurrence";
import { describe as describeRule, explicit, monthlyChoices, panelPresets, presetKeyOf, simplify, withEnd, withInterval, withMonthly, withWeekdays } from "./repeat-rules";

const rule = (s: string): Rule => parseRule(s)!;
const rrules = (start: string) => panelPresets(start).map((p) => [p.key, formatRule(p.rule)]);

describe("panelPresets", () => {
  it("a Monday the 16th: day and nth weekday, no last", () => {
    expect(rrules("2026-11-16")).toEqual([
      ["daily", "FREQ=DAILY"],
      ["weekly", "FREQ=WEEKLY;BYDAY=MO"],
      ["weekdays", "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR"],
      ["monthly-day", "FREQ=MONTHLY;BYMONTHDAY=16"],
      ["monthly-nth", "FREQ=MONTHLY;BYDAY=3MO"],
      ["yearly", "FREQ=YEARLY;BYMONTHDAY=16;BYMONTH=11"],
    ]);
    expect(panelPresets("2026-11-16").map((p) => p.label)).toEqual([
      "Daily",
      "Weekly on Monday",
      "Every weekday (Mon–Fri)",
      "Monthly on day 16",
      "Monthly on the third Monday",
      "Yearly on 16 November",
    ]);
  });

  it("a Friday the 30th: also the last Friday and the last day", () => {
    expect(rrules("2026-10-30").slice(3)).toEqual([
      ["monthly-day", "FREQ=MONTHLY;BYMONTHDAY=30"],
      ["monthly-last", "FREQ=MONTHLY;BYDAY=-1FR"],
      ["monthly-lastday", "FREQ=MONTHLY;BYMONTHDAY=-1"],
      ["yearly", "FREQ=YEARLY;BYMONTHDAY=30;BYMONTH=10"],
    ]);
    expect(panelPresets("2026-10-30").map((p) => p.label)).toContain("Monthly on the last Friday");
    expect(panelPresets("2026-10-30").map((p) => p.label)).toContain("Monthly on the last day");
  });

  it("the 25th of a 31-day month is both the fourth and the last weekday", () => {
    expect(rrules("2026-12-25").map(([k]) => k)).toEqual(["daily", "weekly", "weekdays", "monthly-day", "monthly-nth", "monthly-last", "yearly"]);
  });

  it("the 31st and 29 February keep their day", () => {
    expect(rrules("2026-12-31").map(([k]) => k)).toContain("monthly-lastday");
    expect(rrules("2026-12-31")).toContainEqual(["monthly-day", "FREQ=MONTHLY;BYMONTHDAY=31"]);
    const leap = rrules("2028-02-29");
    expect(leap).toContainEqual(["yearly", "FREQ=YEARLY;BYMONTHDAY=29;BYMONTH=2"]);
    expect(leap.map(([k]) => k)).toContain("monthly-lastday");
  });

  it("every preset is canonical (the server takes its string as it is)", () => {
    for (const start of ["2026-11-16", "2026-10-30", "2026-12-31", "2028-02-29"]) {
      for (const p of panelPresets(start)) expect(parseRule(formatRule(p.rule))).toEqual(p.rule);
    }
  });
});

describe("presetKeyOf", () => {
  it("names each preset by its rule", () => {
    for (const start of ["2026-11-16", "2026-10-30", "2028-02-29"]) {
      for (const p of panelPresets(start)) expect(presetKeyOf(p.rule, start)).toBe(p.key);
    }
  });

  it("an end does not make a preset custom", () => {
    expect(presetKeyOf(rule("FREQ=WEEKLY;BYDAY=MO;COUNT=4"), "2026-11-16")).toBe("weekly");
    expect(presetKeyOf(rule("FREQ=DAILY;UNTIL=20261231"), "2026-11-16")).toBe("daily");
  });

  it("a rule without BY parts takes them from the start", () => {
    expect(presetKeyOf(rule("FREQ=WEEKLY"), "2026-11-16")).toBe("weekly");
    expect(presetKeyOf(rule("FREQ=WEEKLY"), "2026-11-17")).toBe("weekly");
    expect(presetKeyOf(rule("FREQ=MONTHLY"), "2026-11-16")).toBe("monthly-day");
    expect(presetKeyOf(rule("FREQ=YEARLY"), "2026-11-16")).toBe("yearly");
  });

  it("anything else is custom", () => {
    expect(presetKeyOf(rule("FREQ=DAILY;INTERVAL=2"), "2026-11-16")).toBe("custom");
    expect(presetKeyOf(rule("FREQ=WEEKLY;BYDAY=TU"), "2026-11-16")).toBe("custom");
    expect(presetKeyOf(rule("FREQ=WEEKLY;BYDAY=MO,TH"), "2026-11-16")).toBe("custom");
    expect(presetKeyOf(rule("FREQ=MONTHLY;BYDAY=2MO"), "2026-11-16")).toBe("custom");
  });
});

describe("describe", () => {
  it("names a rule in full", () => {
    expect(describeRule(rule("FREQ=DAILY"), "2026-11-16")).toBe("Daily");
    expect(describeRule(rule("FREQ=DAILY;INTERVAL=3"), "2026-11-16")).toBe("Every 3 days");
    expect(describeRule(rule("FREQ=WEEKLY;BYDAY=MO"), "2026-11-16")).toBe("Weekly on Mon");
    expect(describeRule(rule("FREQ=WEEKLY"), "2026-11-17")).toBe("Weekly on Tue");
    expect(describeRule(rule("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR"), "2026-11-16")).toBe("Every weekday");
    expect(describeRule(rule("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH;COUNT=3"), "2026-11-16")).toBe("Every 2 weeks on Mon, Thu, 3 times");
    expect(describeRule(rule("FREQ=MONTHLY;BYMONTHDAY=16"), "2026-11-16")).toBe("Monthly on day 16");
    expect(describeRule(rule("FREQ=MONTHLY;INTERVAL=2;BYDAY=3MO"), "2026-11-16")).toBe("Every 2 months on the third Monday");
    expect(describeRule(rule("FREQ=MONTHLY;BYDAY=-1FR"), "2026-10-30")).toBe("Monthly on the last Friday");
    expect(describeRule(rule("FREQ=MONTHLY;BYMONTHDAY=-1"), "2026-10-30")).toBe("Monthly on the last day");
    expect(describeRule(rule("FREQ=YEARLY;BYMONTHDAY=16;BYMONTH=11"), "2026-11-16")).toBe("Yearly on 16 Nov");
    expect(describeRule(rule("FREQ=YEARLY;INTERVAL=2"), "2026-11-16")).toBe("Every 2 years on 16 Nov");
  });

  it("names its end", () => {
    expect(describeRule(rule("FREQ=DAILY;COUNT=1"), "2026-11-16")).toBe("Daily, 1 time");
    expect(describeRule(rule("FREQ=DAILY;UNTIL=20261130"), "2026-11-16")).toBe("Daily, until 30 Nov 2026");
  });
});

describe("describe in completion mode", () => {
  it("names the interval and the end, no BY parts", () => {
    expect(describeRule(rule("FREQ=WEEKLY;INTERVAL=2"), "2026-11-16", "completion")).toBe("Every 2 weeks");
    expect(describeRule(rule("FREQ=WEEKLY"), "2026-11-16", "completion")).toBe("Weekly");
    expect(describeRule(rule("FREQ=MONTHLY;COUNT=2"), "2026-11-16", "completion")).toBe("Monthly, 2 times");
    expect(describeRule(rule("FREQ=YEARLY"), "2026-11-16", "completion")).toBe("Yearly");
  });
});

describe("explicit", () => {
  it("writes the BY parts the start gives, and keeps the ones the rule has", () => {
    const e = (s: string, start: string) => formatRule(explicit(rule(s), start));
    expect(e("FREQ=DAILY", "2026-11-16")).toBe("FREQ=DAILY");
    expect(e("FREQ=WEEKLY", "2026-11-16")).toBe("FREQ=WEEKLY;BYDAY=MO");
    expect(e("FREQ=WEEKLY;INTERVAL=2", "2026-11-17")).toBe("FREQ=WEEKLY;INTERVAL=2;BYDAY=TU");
    expect(e("FREQ=MONTHLY;COUNT=3", "2026-11-16")).toBe("FREQ=MONTHLY;BYMONTHDAY=16;COUNT=3");
    expect(e("FREQ=YEARLY", "2026-11-16")).toBe("FREQ=YEARLY;BYMONTHDAY=16;BYMONTH=11");
    expect(e("FREQ=WEEKLY;BYDAY=TH", "2026-11-16")).toBe("FREQ=WEEKLY;BYDAY=TH");
    expect(e("FREQ=MONTHLY;BYDAY=2MO", "2026-11-16")).toBe("FREQ=MONTHLY;BYDAY=2MO");
  });
});

describe("monthlyChoices", () => {
  const view = (s: string, start: string) => monthlyChoices(rule(s), start).map((c) => `${c.checked ? "*" : ""}${c.kind}:${c.label}`);

  it("labels the chosen one from the rule and the rest from the start", () => {
    expect(view("FREQ=MONTHLY;BYMONTHDAY=16", "2026-11-16")).toEqual(["*day:On day 16", "nth:On the third Monday", "last:On the last day"]);
    // The rule's day and weekday, not the start's.
    expect(view("FREQ=MONTHLY;BYMONTHDAY=5", "2026-11-16")[0]).toBe("*day:On day 5");
    expect(view("FREQ=MONTHLY;BYDAY=2TU", "2026-11-16")).toContain("*nth:On the second Tuesday");
  });

  it("a start that is both the fourth and the last weekday offers both, and the last one is a rule of its own", () => {
    // 25 Dec 2026 is a Friday: the fourth and the last.
    const kinds = monthlyChoices(rule("FREQ=MONTHLY;BYMONTHDAY=25"), "2026-12-25").map((c) => c.kind);
    expect(kinds).toEqual(["day", "nth", "lastWeekday", "last"]);
    expect(formatRule(withMonthly(rule("FREQ=MONTHLY"), "nth", "2026-12-25"))).toBe("FREQ=MONTHLY;BYDAY=4FR");
    expect(formatRule(withMonthly(rule("FREQ=MONTHLY"), "lastWeekday", "2026-12-25"))).toBe("FREQ=MONTHLY;BYDAY=-1FR");
    expect(view("FREQ=MONTHLY;BYDAY=-1FR", "2026-12-25")).toContain("*lastWeekday:On the last Friday");
  });

  it("a fifth weekday has only the last one", () => {
    expect(monthlyChoices(rule("FREQ=MONTHLY;BYMONTHDAY=30"), "2026-10-30").map((c) => c.kind)).toEqual(["day", "lastWeekday", "last"]);
  });
});

describe("simplify", () => {
  it("drops the BY parts and the week start, keeps the interval and the end", () => {
    expect(formatRule(simplify(rule("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH;WKST=SU;COUNT=3")))).toBe("FREQ=WEEKLY;INTERVAL=2;COUNT=3");
    expect(formatRule(simplify(rule("FREQ=MONTHLY;BYDAY=3MO;UNTIL=20270101")))).toBe("FREQ=MONTHLY;UNTIL=20270101");
    expect(formatRule(simplify(rule("FREQ=YEARLY;BYMONTHDAY=16;BYMONTH=11")))).toBe("FREQ=YEARLY");
  });
});

describe("withEnd", () => {
  it("sets one end and clears the other", () => {
    const r = rule("FREQ=DAILY;COUNT=4");
    expect(formatRule(withEnd(r, { kind: "on", date: "2026-12-01" }))).toBe("FREQ=DAILY;UNTIL=20261201");
    expect(formatRule(withEnd(rule("FREQ=DAILY;UNTIL=20261201"), { kind: "after", n: 5 }))).toBe("FREQ=DAILY;COUNT=5");
    expect(formatRule(withEnd(r, { kind: "never" }))).toBe("FREQ=DAILY");
  });

  it("keeps a count in 1..999", () => {
    expect(withEnd(rule("FREQ=DAILY"), { kind: "after", n: 0 }).count).toBe(1);
    expect(withEnd(rule("FREQ=DAILY"), { kind: "after", n: 5000 }).count).toBe(999);
  });
});

describe("withInterval", () => {
  it("clamps to 1..99 and changes the unit, dropping parts that belong to the old one", () => {
    expect(withInterval(rule("FREQ=DAILY"), 0).interval).toBe(1);
    expect(withInterval(rule("FREQ=DAILY"), 120).interval).toBe(99);
    expect(formatRule(withInterval(rule("FREQ=DAILY"), 2))).toBe("FREQ=DAILY;INTERVAL=2");
    expect(formatRule(withInterval(rule("FREQ=WEEKLY;BYDAY=MO,TH;COUNT=3"), 2, "monthly"))).toBe("FREQ=MONTHLY;INTERVAL=2;COUNT=3");
    // The same unit keeps its parts.
    expect(formatRule(withInterval(rule("FREQ=WEEKLY;BYDAY=MO,TH"), 2, "weekly"))).toBe("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH");
  });
});

describe("withWeekdays", () => {
  it("writes WKST only for an interval above 1 with two or more days and a week start that is not Monday", () => {
    const w = (s: string, days: number[], ws: number) => formatRule(withWeekdays(rule(s), days as never, ws));
    expect(w("FREQ=WEEKLY", [1, 4], 7)).toBe("FREQ=WEEKLY;BYDAY=MO,TH");
    expect(w("FREQ=WEEKLY;INTERVAL=2", [4, 1], 7)).toBe("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH;WKST=SU");
    expect(w("FREQ=WEEKLY;INTERVAL=2", [1, 4], 1)).toBe("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH");
    expect(w("FREQ=WEEKLY;INTERVAL=2", [4], 7)).toBe("FREQ=WEEKLY;INTERVAL=2;BYDAY=TH");
    expect(w("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH;WKST=SU", [1, 4], 1)).toBe("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH");
    expect(w("FREQ=WEEKLY;INTERVAL=2", [1, 4], 6)).toBe("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH;WKST=SA");
  });

  it("sorts and dedupes the days, and refuses none", () => {
    expect(withWeekdays(rule("FREQ=WEEKLY"), [5, 1, 5], 1).byDay).toEqual([1, 5]);
    const r = rule("FREQ=WEEKLY;BYDAY=MO");
    expect(withWeekdays(r, [], 1)).toBe(r);
  });
});

describe("withMonthly", () => {
  it("picks the day, the nth weekday or the last day from the start", () => {
    const r = rule("FREQ=MONTHLY;INTERVAL=2");
    expect(formatRule(withMonthly(r, "day", "2026-11-16"))).toBe("FREQ=MONTHLY;INTERVAL=2;BYMONTHDAY=16");
    expect(formatRule(withMonthly(r, "nth", "2026-11-16"))).toBe("FREQ=MONTHLY;INTERVAL=2;BYDAY=3MO");
    expect(formatRule(withMonthly(r, "last", "2026-11-16"))).toBe("FREQ=MONTHLY;INTERVAL=2;BYMONTHDAY=-1");
    // A fifth weekday is the last one.
    expect(formatRule(withMonthly(r, "nth", "2026-10-30"))).toBe("FREQ=MONTHLY;INTERVAL=2;BYDAY=-1FR");
    // One choice replaces the other.
    expect(formatRule(withMonthly(rule("FREQ=MONTHLY;BYDAY=3MO"), "day", "2026-11-16"))).toBe("FREQ=MONTHLY;BYMONTHDAY=16");
  });
});
