import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { epochDayOfIso, isoOfEpochDay, parseIsoDate, type PlainDate } from "../core/time";
import {
  addInterval,
  formatRule,
  isSimple,
  matches,
  nextDate,
  parseRule,
  repeatLabel,
  type Rule,
  type Weekday,
} from "./recurrence";

const day = (s: string) => {
  const n = epochDayOfIso(s);
  if (n === undefined) throw new Error(`bad date ${s}`);
  return n;
};
const iso = (n: number | undefined) => (n === undefined ? null : isoOfEpochDay(n));
const rule = (s: string) => {
  const r = parseRule(s);
  if (r === null) throw new Error(`not a rule: ${s}`);
  return r;
};

// ---------------------------------------------------------------------------------------------
// The shared corpus (plan R2): checked by hand against a calendar, not produced by this code.

interface ExpandCase {
  name: string;
  rule: string;
  mode: "due" | "completion";
  anchor: string;
  exdates: string[];
  future: string[];
  next: { after: string; is: string | null }[];
  addInterval: { from: string; is: string }[];
}
const corpus = JSON.parse(
  readFileSync(resolve(import.meta.dirname, "../../../../proto/testdata/recurrence/expand.json"), "utf8"),
) as { cases: ExpandCase[] };

/** The corpus' `future` by stepping `nextDate` (COUNT relative to the anchor, A2; exdates counted, then dropped). */
function future(c: ExpandCase): string[] {
  if (c.mode === "completion") return [];
  const r = rule(c.rule);
  const anchor = day(c.anchor);
  const ex = new Set(c.exdates.map(day));
  const out: string[] = [];
  let left = r.count === undefined ? Infinity : r.count - 1;
  let d: number | undefined = anchor;
  while (out.length < 8 && left > 0) {
    d = nextDate(r, anchor, d);
    if (d === undefined) break;
    left--;
    if (!ex.has(d)) out.push(isoOfEpochDay(d));
  }
  return out;
}

describe("the expansion corpus (proto/testdata/recurrence/expand.json)", () => {
  it("has at least 25 cases, each with a canonical rule", () => {
    expect(corpus.cases.length).toBeGreaterThanOrEqual(25);
    for (const c of corpus.cases) {
      expect(formatRule(rule(c.rule)), c.name).toBe(c.rule);
      if (c.mode === "completion") expect(isSimple(rule(c.rule)), c.name).toBe(true);
    }
  });

  it.each(corpus.cases.map((c) => [c.name, c] as const))("%s", (_name, c) => {
    const r = rule(c.rule);
    const anchor = day(c.anchor);
    expect(future(c)).toEqual(c.future);
    for (const n of c.next) expect(iso(nextDate(r, anchor, day(n.after))), `next after ${n.after}`).toBe(n.is);
    for (const a of c.addInterval) expect(iso(addInterval(r, day(a.from))), `addInterval from ${a.from}`).toBe(a.is);
  });
});

// ---------------------------------------------------------------------------------------------
// parse / format (the corpus parse test, both ways, comes with Task 2's parse.json in Task 4).

describe("parseRule and formatRule", () => {
  it.each([
    "FREQ=DAILY",
    "FREQ=DAILY;INTERVAL=99",
    "FREQ=DAILY;COUNT=1",
    "FREQ=DAILY;COUNT=999",
    "FREQ=WEEKLY",
    "FREQ=WEEKLY;INTERVAL=2",
    "FREQ=WEEKLY;BYDAY=MO",
    "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR,SA,SU",
    "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH",
    "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,SU;WKST=SU",
    "FREQ=WEEKLY;INTERVAL=3;BYDAY=TU,TH;WKST=WE",
    "FREQ=WEEKLY;BYDAY=MO;UNTIL=20261231",
    "FREQ=MONTHLY",
    "FREQ=MONTHLY;INTERVAL=2",
    "FREQ=MONTHLY;BYMONTHDAY=16",
    "FREQ=MONTHLY;BYMONTHDAY=31",
    "FREQ=MONTHLY;BYMONTHDAY=-1",
    "FREQ=MONTHLY;BYDAY=3MO",
    "FREQ=MONTHLY;BYDAY=4SU",
    "FREQ=MONTHLY;BYDAY=-1FR",
    "FREQ=MONTHLY;INTERVAL=3;BYDAY=1TU;COUNT=4",
    "FREQ=YEARLY",
    "FREQ=YEARLY;INTERVAL=2;UNTIL=20300101",
    "FREQ=YEARLY;BYMONTHDAY=16;BYMONTH=11",
    "FREQ=YEARLY;INTERVAL=4;BYMONTHDAY=29;BYMONTH=2",
  ])("accepts the canonical %s and gives it back", (s) => {
    expect(formatRule(rule(s))).toBe(s);
  });

  it("reads each part into the rule", () => {
    expect(parseRule("FREQ=DAILY")).toEqual({ freq: "daily", interval: 1 });
    expect(parseRule("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,SU;WKST=SU;COUNT=10")).toEqual({
      freq: "weekly",
      interval: 2,
      byDay: [1, 7],
      wkst: 7,
      count: 10,
    });
    expect(parseRule("FREQ=MONTHLY;BYDAY=-1FR;UNTIL=20261231")).toEqual({
      freq: "monthly",
      interval: 1,
      nth: { n: -1, weekday: 5 },
      until: "2026-12-31",
    });
    expect(parseRule("FREQ=MONTHLY;BYMONTHDAY=-1")).toEqual({ freq: "monthly", interval: 1, monthDay: -1 });
    expect(parseRule("FREQ=YEARLY;BYMONTHDAY=29;BYMONTH=2")).toEqual({ freq: "yearly", interval: 1, month: 2, monthDay: 29 });
  });

  it.each([
    ["", "empty"],
    ["FREQ=DAILY;", "a trailing separator"],
    ["RRULE:FREQ=DAILY", "the RRULE: prefix"],
    ["freq=daily", "lower case"],
    ["FREQ=Daily", "mixed case"],
    ["FREQ=DAILY; INTERVAL=2", "a space"],
    ["FREQ=HOURLY", "an unknown frequency"],
    ["INTERVAL=2", "no FREQ"],
    ["INTERVAL=2;FREQ=DAILY", "parts out of order"],
    ["FREQ=DAILY;INTERVAL=1", "INTERVAL=1 is the default"],
    ["FREQ=DAILY;INTERVAL=0", "INTERVAL below 1"],
    ["FREQ=DAILY;INTERVAL=100", "INTERVAL above 99"],
    ["FREQ=DAILY;INTERVAL=02", "a leading zero"],
    ["FREQ=DAILY;INTERVAL=2.0", "not an integer"],
    ["FREQ=DAILY;INTERVAL=+2", "a sign"],
    ["FREQ=DAILY;INTERVAL=2;INTERVAL=2", "a duplicate part"],
    ["FREQ=DAILY;FOO=1", "an unknown part"],
    ["FREQ=DAILY;BYDAY=MO", "BYDAY on daily"],
    ["FREQ=DAILY;BYMONTHDAY=1", "BYMONTHDAY on daily"],
    ["FREQ=WEEKLY;BYDAY=TU,MO", "unsorted weekdays"],
    ["FREQ=WEEKLY;BYDAY=MO,MO", "a duplicate weekday"],
    ["FREQ=WEEKLY;BYDAY=", "no weekday"],
    ["FREQ=WEEKLY;BYDAY=1MO", "an ordinal on weekly"],
    ["FREQ=WEEKLY;BYDAY=XX", "an unknown weekday"],
    ["FREQ=WEEKLY;BYMONTHDAY=1", "BYMONTHDAY on weekly"],
    ["FREQ=WEEKLY;BYDAY=MO;WKST=SU", "WKST with one day"],
    ["FREQ=WEEKLY;BYDAY=MO,TU;WKST=SU", "WKST with INTERVAL 1"],
    ["FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TU;WKST=MO", "WKST=MO is the default"],
    ["FREQ=WEEKLY;INTERVAL=2;WKST=SU", "WKST without days"],
    ["FREQ=MONTHLY;BYMONTHDAY=0", "BYMONTHDAY=0"],
    ["FREQ=MONTHLY;BYMONTHDAY=32", "BYMONTHDAY above 31"],
    ["FREQ=MONTHLY;BYMONTHDAY=-2", "BYMONTHDAY -2"],
    ["FREQ=MONTHLY;BYDAY=5MO", "a fifth weekday"],
    ["FREQ=MONTHLY;BYDAY=0MO", "a zeroth weekday"],
    ["FREQ=MONTHLY;BYDAY=+1MO", "a signed ordinal"],
    ["FREQ=MONTHLY;BYDAY=-2MO", "the second last weekday"],
    ["FREQ=MONTHLY;BYDAY=MO", "a weekday without ordinal on monthly"],
    ["FREQ=MONTHLY;BYDAY=1MO,2TU", "two ordinal weekdays"],
    ["FREQ=MONTHLY;BYDAY=1MO;BYMONTHDAY=1", "both BYDAY and BYMONTHDAY"],
    ["FREQ=MONTHLY;BYMONTHDAY=1;BYMONTH=1", "BYMONTH on monthly"],
    ["FREQ=MONTHLY;BYMONTHDAY=1;WKST=SU", "WKST on monthly"],
    ["FREQ=YEARLY;BYMONTH=11", "BYMONTH without BYMONTHDAY"],
    ["FREQ=YEARLY;BYMONTHDAY=16", "BYMONTHDAY without BYMONTH"],
    ["FREQ=YEARLY;BYMONTH=11;BYMONTHDAY=16", "BYMONTH before BYMONTHDAY"],
    ["FREQ=YEARLY;BYMONTHDAY=1;BYMONTH=13", "BYMONTH above 12"],
    ["FREQ=YEARLY;BYMONTHDAY=-1;BYMONTH=2", "BYMONTHDAY -1 on yearly"],
    ["FREQ=YEARLY;BYMONTHDAY=30;BYMONTH=2", "30 February never occurs"],
    ["FREQ=YEARLY;BYMONTHDAY=31;BYMONTH=4", "31 April never occurs"],
    ["FREQ=YEARLY;BYDAY=MO", "BYDAY on yearly"],
    ["FREQ=DAILY;COUNT=0", "COUNT below 1"],
    ["FREQ=DAILY;COUNT=1000", "COUNT above 999"],
    ["FREQ=DAILY;COUNT=-1", "a negative COUNT"],
    ["FREQ=DAILY;COUNT=5;UNTIL=20261231", "COUNT and UNTIL"],
    ["FREQ=DAILY;UNTIL=20260231", "an impossible UNTIL"],
    ["FREQ=DAILY;UNTIL=2026-12-31", "UNTIL with dashes"],
    ["FREQ=DAILY;UNTIL=20261231T000000Z", "UNTIL with a time"],
  ])("refuses %j (%s)", (s) => {
    expect(parseRule(s)).toBeNull();
  });

  it("formatRule writes the canonical form of what it is given", () => {
    expect(formatRule({ freq: "weekly", interval: 1, byDay: [5, 1, 3, 1] })).toBe("FREQ=WEEKLY;BYDAY=MO,WE,FR");
    // WKST only where it changes the dates (A1, A34); Monday is never written.
    expect(formatRule({ freq: "weekly", interval: 1, byDay: [1, 2], wkst: 7 })).toBe("FREQ=WEEKLY;BYDAY=MO,TU");
    expect(formatRule({ freq: "weekly", interval: 2, byDay: [1], wkst: 7 })).toBe("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO");
    expect(formatRule({ freq: "weekly", interval: 2, byDay: [1, 2], wkst: 1 })).toBe("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TU");
    expect(formatRule({ freq: "weekly", interval: 2, byDay: [1, 2] })).toBe("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TU");
    // Duplicates do not count as days: one day, so no WKST (the string parses back).
    expect(formatRule({ freq: "weekly", interval: 2, byDay: [1, 1], wkst: 7 })).toBe("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO");
    expect(formatRule({ freq: "yearly", interval: 1, month: 3, monthDay: 1, until: "2030-01-01" })).toBe(
      "FREQ=YEARLY;BYMONTHDAY=1;BYMONTH=3;UNTIL=20300101",
    );
  });

  it("isSimple: no BY parts (completion mode, A9)", () => {
    expect(isSimple(rule("FREQ=DAILY;INTERVAL=3;COUNT=4"))).toBe(true);
    expect(isSimple(rule("FREQ=WEEKLY;INTERVAL=2;UNTIL=20261231"))).toBe(true);
    expect(isSimple(rule("FREQ=MONTHLY"))).toBe(true);
    expect(isSimple(rule("FREQ=WEEKLY;BYDAY=MO"))).toBe(false);
    expect(isSimple(rule("FREQ=MONTHLY;BYDAY=3MO"))).toBe(false);
    expect(isSimple(rule("FREQ=MONTHLY;BYMONTHDAY=16"))).toBe(false);
    expect(isSimple(rule("FREQ=YEARLY;BYMONTHDAY=16;BYMONTH=11"))).toBe(false);
  });
});

describe("repeatLabel", () => {
  it.each([
    ["FREQ=DAILY", "Daily"],
    ["FREQ=DAILY;COUNT=3", "Daily"],
    ["FREQ=WEEKLY;BYDAY=MO", "Weekly"],
    ["FREQ=WEEKLY;BYDAY=MO,TH", "Weekly"],
    ["FREQ=WEEKLY", "Weekly"],
    ["FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR", "Every weekday"],
    ["FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR,SA", "Weekly"],
    ["FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TU,WE,TH,FR", "Every 2 weeks"],
    ["FREQ=MONTHLY;BYDAY=-1FR", "Monthly"],
    ["FREQ=YEARLY;BYMONTHDAY=16;BYMONTH=11", "Yearly"],
    ["FREQ=DAILY;INTERVAL=3", "Every 3 days"],
    ["FREQ=WEEKLY;INTERVAL=2;BYDAY=MO", "Every 2 weeks"],
    ["FREQ=MONTHLY;INTERVAL=6;BYMONTHDAY=1", "Every 6 months"],
    ["FREQ=YEARLY;INTERVAL=5", "Every 5 years"],
  ])("%s → %s", (s, label) => {
    expect(repeatLabel(rule(s))).toBe(label);
  });
});

describe("nextDate", () => {
  it("gives up after 1 000 periods (29 Feb on a phase without leap years)", () => {
    // 2025 + 4k is never a leap year.
    expect(nextDate(rule("FREQ=YEARLY;INTERVAL=4;BYMONTHDAY=29;BYMONTH=2"), day("2025-03-01"), day("2025-03-01"))).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------------------------
// Property: nextDate and matches against a naive day-by-day oracle written from the spec §4.1 phase
// definitions over Temporal.PlainDate arithmetic (core/time only parses the first date; every other
// date comes from Temporal's own `add`, never from the civil helpers under test).

interface OracleDay {
  year: number;
  month: number;
  day: number;
  dow: number;
  dim: number;
}
const TABLE_FIRST: PlainDate = parseIsoDate("2021-01-01");
const BASE = TABLE_FIRST.since(parseIsoDate("1970-01-01"), { largestUnit: "days" }).days;
const TABLE: OracleDay[] = [];
for (let d = TABLE_FIRST; d.year < 2038; d = d.add({ days: 1 })) {
  TABLE.push({ year: d.year, month: d.month, day: d.day, dow: d.dayOfWeek, dim: d.daysInMonth });
}
const at = (n: number): OracleDay => {
  const o = TABLE[n - BASE];
  if (o === undefined) throw new Error(`day ${n} outside the oracle table`);
  return o;
};
const mod = (a: number, n: number) => ((a % n) + n) % n;

function oracleMatches(r: Rule, anchor: number, n: number): boolean {
  const a = at(anchor);
  const d = at(n);
  switch (r.freq) {
    case "daily":
      return mod(n - anchor, r.interval) === 0;
    case "weekly": {
      const days = r.byDay ?? [a.dow];
      if (!days.includes(d.dow as Weekday)) return false;
      const wkst = r.wkst ?? 1;
      const startOf = (m: number) => m - mod(at(m).dow - wkst, 7);
      return mod((startOf(n) - startOf(anchor)) / 7, r.interval) === 0;
    }
    case "monthly": {
      if (mod(d.year * 12 + d.month - (a.year * 12 + a.month), r.interval) !== 0) return false;
      if (r.nth) {
        if (d.dow !== r.nth.weekday) return false;
        return r.nth.n === -1 ? d.day + 7 > d.dim : Math.ceil(d.day / 7) === r.nth.n;
      }
      const md = r.monthDay ?? a.day;
      return md === -1 ? d.day === d.dim : d.day === md;
    }
    case "yearly":
      return mod(d.year - a.year, r.interval) === 0 && d.month === (r.month ?? a.month) && d.day === (r.monthDay ?? a.day);
  }
}

const HORIZON = 3 * 366;
/** The first matching day after `after` within the horizon, `undefined` past UNTIL, `"beyond"` when none within it. */
function oracleNext(r: Rule, anchor: number, after: number): number | undefined | "beyond" {
  const until = r.until === undefined ? Infinity : day(r.until);
  for (let n = after + 1; n <= after + HORIZON; n++) {
    if (n > until) return undefined;
    if (oracleMatches(r, anchor, n)) return n;
  }
  return "beyond";
}

// mulberry32: a seeded generator, so a failure reproduces.
function rng(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomRule(rand: () => number, anchor: number): Rule {
  const int = (lo: number, hi: number) => lo + Math.floor(rand() * (hi - lo + 1));
  const freq = (["daily", "weekly", "monthly", "yearly"] as const)[int(0, 3)]!;
  const r: Rule = { freq, interval: rand() < 0.3 ? 1 : int(2, 5) };
  if (freq === "weekly" && rand() < 0.8) {
    const days = ([1, 2, 3, 4, 5, 6, 7] as const).filter(() => rand() < 0.4);
    r.byDay = days.length > 0 ? days : [int(1, 7) as Weekday];
    if (r.interval > 1 && r.byDay.length >= 2 && rand() < 0.5) r.wkst = int(2, 7) as Weekday;
  } else if (freq === "monthly") {
    const k = rand();
    if (k < 0.4) r.monthDay = rand() < 0.2 ? -1 : int(1, 31);
    else if (k < 0.8) r.nth = { n: ([1, 2, 3, 4, -1] as const)[int(0, 4)]!, weekday: int(1, 7) as Weekday };
  } else if (freq === "yearly" && rand() < 0.8) {
    r.month = int(1, 12);
    r.monthDay = r.month === 2 && rand() < 0.5 ? 29 : int(1, [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][r.month - 1]!); // 29 Feb: leap years only
  }
  const end = rand();
  if (end < 0.2) r.until = isoOfEpochDay(anchor + int(0, 800));
  else if (end < 0.3) r.count = int(1, 999);
  return r;
}

describe("nextDate and matches against a day-by-day oracle", () => {
  const rand = rng(20261117);
  const first = day("2023-01-01");
  const span = day("2030-12-31") - first;
  const trials = Array.from({ length: 600 }, () => {
    const anchor = first + Math.floor(rand() * span);
    return { anchor, r: randomRule(rand, anchor) };
  });

  it("the random rules are canonical", () => {
    for (const { r } of trials) expect(parseRule(formatRule(r))).toEqual(r);
  });

  it("nextDate equals the oracle over a 3-year horizon", () => {
    for (const { r, anchor } of trials) {
      const label = `${formatRule(r)} anchor ${isoOfEpochDay(anchor)}`;
      // Single points, before and after the anchor.
      for (const after of [anchor - 40, anchor - 1, anchor, anchor + 1, anchor + 29, anchor + 200]) {
        const want = oracleNext(r, anchor, after);
        const got = nextDate(r, anchor, after);
        if (want === "beyond") {
          if (got !== undefined) expect(got - after, `${label} after ${isoOfEpochDay(after)}`).toBeGreaterThan(HORIZON);
        } else expect(iso(got), `${label} after ${isoOfEpochDay(after)}`).toBe(iso(want));
      }
      // A chain of up to 12 steps from the anchor, within the horizon.
      let after = anchor;
      for (let i = 0; i < 12 && after <= anchor + HORIZON; i++) {
        const want = oracleNext(r, anchor, after);
        const got = nextDate(r, anchor, after);
        if (want === "beyond") {
          if (got !== undefined) expect(got - after, label).toBeGreaterThan(HORIZON);
          break;
        }
        expect(iso(got), `${label} step ${i}`).toBe(iso(want));
        if (want === undefined) break;
        after = want;
      }
    }
  });

  it("matches agrees with the oracle", () => {
    for (const { r, anchor } of trials) {
      for (let n = anchor - 60; n <= anchor + 400; n++) {
        if (matches(r, anchor, n) !== oracleMatches(r, anchor, n)) {
          expect.fail(`${formatRule(r)} anchor ${isoOfEpochDay(anchor)} day ${isoOfEpochDay(n)}`);
        }
      }
    }
  });
});
