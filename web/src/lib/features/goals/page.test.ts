import { create } from "@bufbuild/protobuf";
import { TimestampSchema } from "@bufbuild/protobuf/wkt";
import { describe, expect, it } from "vitest";
import { ScheduleKind, TaskStatus } from "../../core/pb/todopia/sync/v1/entities_pb";
import { epochDayOfIso } from "../../core/time";
import type { GoalNumbers } from "../../model/goal-math";
import { goal, goalCheckin, task } from "../../../../test/sync-fixtures";
import { formatFull } from "../../model/goal-math";
import { dayMonth, editableValue, fullDate, linkable, logHint, monthYear, numberCards, parseValue, percentLabel, rate, recentMomentum, signed, statusText, stepsOf } from "./page";

// The goal page's words and lists (goals spec §6.2-§6.3), pure: the numbers' cards, the status, the log hint, the
// parsing of a typed value, the steps.

const L = "en-US";
const yt = goal("yt", { title: "50,000 YouTube subscribers", unit: "subscribers", startValue: 1200, startDate: "2025-09-01", targetValue: 50000, deadline: "2027-12-31", milestones: [5000, 10000, 25000] });
const weight = goal("w", { unit: "kg", startValue: 92, startDate: "2026-11-01", targetValue: 80, deadline: "2027-06-01" });
const base = (over: Partial<GoalNumbers>): GoalNumbers => ({ current: 0, progress: 0, reached: false, status: { kind: "none" }, ...over });

describe("dates", () => {
  it("reads as Sep 2025, Dec 8 and Dec 31, 2027", () => {
    expect(monthYear("2025-09-01")).toBe("Sep 2025");
    expect(dayMonth("2026-12-08")).toBe("Dec 8");
    expect(fullDate("2027-12-31")).toBe("Dec 31, 2027");
  });
});

describe("signed", () => {
  it("follows the value's sign, with the prefix after it", () => {
    expect(signed(800, "", L)).toBe("+800");
    expect(signed(-0.9, "", L)).toBe("−0.9");
    expect(signed(1234.5, "$", L)).toBe("+$1,234.5");
    expect(signed(0, "", L)).toBe("0");
  });
});

describe("statusText", () => {
  it("says days under two weeks and weeks from two weeks, toward the target either way", () => {
    expect(statusText(base({ status: { kind: "behind", days: 10, weeks: 1 } }))).toBe("10 days behind plan");
    expect(statusText(base({ status: { kind: "behind", days: 81, weeks: 12 } }))).toBe("12 weeks behind plan");
    expect(statusText(base({ status: { kind: "ahead", days: 13, weeks: 2 } }))).toBe("13 days ahead");
    expect(statusText(base({ status: { kind: "ahead", days: 14, weeks: 2 } }))).toBe("2 weeks ahead");
    expect(statusText(base({ status: { kind: "on-track" } }))).toBe("On track");
    expect(statusText(base({ status: { kind: "deadline-passed" } }))).toBe("Deadline passed");
  });

  it("none without a deadline; a reached goal says so instead", () => {
    expect(statusText(base({}))).toBeUndefined();
    expect(statusText(base({ reached: true, status: { kind: "ahead", days: 30, weeks: 4 } }))).toBe("Goal reached");
    expect(statusText(base({ reached: true }))).toBe("Goal reached");
  });
});

describe("numberCards", () => {
  it("a goal with a deadline: last 30 days, needed per month, the forecast against the deadline", () => {
    const cards = numberCards(yt, base({ current: 23400, per30: 1700, neededPerMonth: 2077.3, monthsLeft: 12.6, forecast: "2028-02-10" }), L);
    expect(cards.map((c) => c.label)).toEqual(["Last 30 days", "Needed per month", "At this pace you finish"]);
    expect(cards.map((c) => c.value)).toEqual(["+1,700 subscribers", "+2,077 subscribers", "Feb 2028"]);
    expect(cards[1]!.hint).toBe("to finish by Dec 2027 · 13 months left");
    expect(cards[2]!.hint).toBe("1 month after the deadline");
    expect(numberCards(yt, base({ forecast: "2027-06-01" }), L)[2]!.hint).toBe("before the deadline");
    expect(numberCards(yt, base({ forecast: "2028-01-09" }), L)[2]!.hint).toBe("9 days after the deadline");
    expect(numberCards(yt, base({ forecast: "2028-01-01" }), L)[2]!.hint).toBe("1 day after the deadline");
    expect(numberCards(yt, base({ forecast: "2028-04-30" }), L)[2]!.hint).toBe("4 months after the deadline");
  });

  it("a goal that goes down signs its pace and its need negative", () => {
    const cards = numberCards(weight, base({ current: 90, per30: -0.9, neededPerMonth: -1.75, monthsLeft: 5.6, forecast: null }), L);
    expect(cards[0]!.value).toBe("−0.9 kg");
    expect(cards[1]!.value).toBe("−1.75 kg");
    expect(cards[2]).toMatchObject({ value: "—", hint: "At this pace you don't get closer" });
  });

  it("no pace yet: how far is left and the need; the forecast's card alone asks for a few logs", () => {
    const cards = numberCards(yt, base({ current: 23400, progress: 0.4549, neededPerMonth: 100, monthsLeft: 20 }), L);
    expect(cards.map((c) => c.label)).toEqual(["To go", "Needed per month", "At this pace you finish"]);
    expect(cards[0]).toEqual({ label: "To go", value: "26,600 subscribers", hint: "45% of the way" });
    expect(cards[2]).toMatchObject({ value: "Warming up", hint: "Log progress a few times to see your pace" });
  });

  it("no pace and no deadline: the nearest milestone ahead, in either direction and any stored order", () => {
    const open = goal("o", { unit: "kg", startValue: 0, startDate: "2026-12-14", targetValue: 95, milestones: [90, 85, 82.5] });
    const cards = numberCards(open, base({ current: 80, progress: 80 / 95 }), L);
    expect(cards.map((c) => c.label)).toEqual(["To go", "Next milestone", "At this pace you finish"]);
    expect(cards[0]).toEqual({ label: "To go", value: "15 kg", hint: "84% of the way" });
    expect(cards[1]).toEqual({ label: "Next milestone", value: "82.5 kg", hint: "2.5 to go" });
    const down = goal("d", { unit: "kg", startValue: 92, startDate: "2026-12-14", targetValue: 80, milestones: [85, 90] });
    expect(numberCards(down, base({ current: 91, progress: 1 / 12 }), L)[1]).toEqual({ label: "Next milestone", value: "90 kg", hint: "1 to go" });
  });

  it("no pace, no deadline, every milestone passed: how many, never the finish's distance twice; none: the start", () => {
    const passed = goal("p", { unit: "", startValue: 0, startDate: "2026-12-14", targetValue: 100, milestones: [25, 50] });
    expect(numberCards(passed, base({ current: 60, progress: 0.6 }), L)[1]).toEqual({ label: "Milestones", value: "2 of 2 passed", hint: "only the finish is left" });
    const bare = goal("b", { unit: "", startValue: 0, startDate: "2026-12-14", targetValue: 100 });
    expect(numberCards(bare, base({ current: 60, progress: 0.6 }), L)[1]).toEqual({ label: "Started", value: "Dec 14, 2026" });
  });

  it("a reached goal without a pace keeps the pace cards", () => {
    expect(numberCards(yt, base({ current: 50000, progress: 1, reached: true }), L)[0]!.label).toBe("Last 30 days");
  });

  it("without a deadline the second number is the average per month since the start", () => {
    const open = goal("o", { unit: "", startValue: 0, startDate: "2026-09-01", targetValue: 100 });
    const cards = numberCards(open, base({ per30: 5, avgPerMonth: 4.5, forecast: "2027-03-01" }), L);
    expect(cards[1]).toEqual({ label: "Average per month", value: "+4.5", hint: "since Sep 2026" });
    expect(cards[2]!.hint).toBeUndefined();
  });

  it("past the deadline or reached, nothing is needed per month", () => {
    expect(numberCards(yt, base({ status: { kind: "deadline-passed" } }), L)[1]).toMatchObject({ value: "—", hint: "Deadline passed" });
    expect(numberCards(yt, base({ monthsLeft: 0 }), L)[1]).toMatchObject({ value: "—", hint: "The deadline is today" });
    const reached = numberCards(yt, base({ reached: true, per30: 10, monthsLeft: 3 }), L);
    expect(reached[1]).toMatchObject({ value: "—", hint: "Goal reached" });
    expect(reached[2]).toMatchObject({ value: "—", hint: "Goal reached" });
  });
});

const PV = (text: string, prefix: string, locale = L) => parseValue(text, prefix, locale);

describe("parseValue", () => {
  it("reads grouped and decimal numbers, a minus and the goal's prefix", () => {
    expect(PV("25100", "")).toBe(25100);
    expect(PV(" 25,100 ", "")).toBe(25100);
    expect(PV("1,234,567.5", "")).toBe(1234567.5);
    expect(PV("92,5", "")).toBe(92.5);
    expect(PV("1.234,5", "")).toBe(1234.5);
    expect(PV("−3", "")).toBe(-3);
    expect(PV("$1,200", "$")).toBe(1200);
    expect(PV("25 100", "")).toBe(25100);
  });

  it("reads the locale's grouping and decimal separator first: de-DE groups with a point, ru-RU and fr-FR with spaces", () => {
    expect(PV("25.100", "", "de-DE")).toBe(25100);
    expect(PV("1.234.567,5", "", "de-DE")).toBe(1234567.5);
    expect(PV("92,5", "", "de-DE")).toBe(92.5);
    expect(PV("92.5", "", "de-DE")).toBe(92.5); // not a grouping: the other convention's decimal
    expect(PV("1,234", "", "ru-RU")).toBe(1.234);
    expect(PV("1\u00a0234,5", "", "ru-RU")).toBe(1234.5);
    expect(PV("25\u202f100", "", "fr-FR")).toBe(25100);
    expect(PV("1’234.5", "", "de-CH")).toBe(1234.5);
    expect(PV("25.100", "", "en-US")).toBe(25.1);
  });

  it("round-trips what the field shows and what the page shows, in each locale", () => {
    for (const locale of ["en-US", "de-DE", "ru-RU", "fr-FR", "de-CH", "hi-IN"]) {
      for (const v of [23400, 92.5, -0.9, 1234567.25, 0, 0.05]) {
        expect(PV(editableValue(v, locale), "", locale), `${locale} ${editableValue(v, locale)}`).toBe(v);
        expect(PV(formatFull(v, "", locale), "", locale), `${locale} ${formatFull(v, "", locale)}`).toBe(v);
      }
    }
    expect(editableValue(23400, "de-DE")).toBe("23400");
    expect(editableValue(92.5, "de-DE")).toBe("92,5");
  });

  it("round-trips a negative value where the field shows it after a bidi mark (ar-EG, he-IL, fa-IR: U+200E before the minus)", () => {
    for (const locale of ["ar-EG", "he-IL", "fa-IR"]) {
      for (const v of [-0.9, -12.5, -23400]) expect(PV(editableValue(v, locale), "", locale), `${locale} ${JSON.stringify(editableValue(v, locale))}`).toBe(v);
    }
    expect(PV("‏-3؜", "", "ar-EG")).toBe(-3);
  });

  it("nothing for an empty or a non-number", () => {
    expect(PV("", "")).toBeUndefined();
    expect(PV("  ", "")).toBeUndefined();
    expect(PV("abc", "")).toBeUndefined();
    expect(PV("1e999", "")).toBeUndefined();
  });
});

describe("logHint", () => {
  it("the change since the last log and the next stop", () => {
    expect(logHint(yt, 23400, "2026-12-08", 23500, L)).toEqual({ change: "+100 since Dec 8", next: "1,500 to 25k" });
    expect(logHint(yt, 23400, "2026-12-08", 23400, L)).toEqual({ change: "Same as now", next: "1,600 to 25k" });
  });

  it("passing a milestone names it; past several, the furthest; the target is reached", () => {
    expect(logHint(yt, 23400, "2026-12-08", 25100, L)).toEqual({ change: "+1,700 since Dec 8", passes: "passes 25k!" });
    expect(logHint(yt, 4000, "2026-12-08", 26000, L)!.passes).toBe("passes 25k!");
    expect(logHint(yt, 23400, "2026-12-08", 51000, L)!.passes).toBe("reaches the goal!");
  });

  it("backwards passes nothing; past the target there is no next stop", () => {
    expect(logHint(yt, 23400, "2026-12-08", 23000, L)).toEqual({ change: "−400 since Dec 8", next: "2,000 to 25k" });
    expect(logHint(yt, 51000, "2026-12-08", 52000, L)).toEqual({ change: "+1,000 since Dec 8" });
    expect(logHint(yt, 23400, "2026-12-08", undefined, L)).toBeUndefined();
  });
});

describe("steps", () => {
  const ZONE = "UTC";
  const today = epochDayOfIso("2026-12-13")!; // a Sunday
  const at = (iso: string) => create(TimestampSchema, { seconds: BigInt(Date.parse(`${iso}T12:00:00Z`) / 1000) });
  const done = (id: string, iso: string) => task(id, { goalId: "yt", status: TaskStatus.DONE, completedAt: at(iso) });
  const tasks = [
    task("later", { goalId: "yt", scheduleKind: ScheduleKind.ALL_DAY, startDate: "2026-12-16", endDate: "2026-12-16" }),
    task("undated", { goalId: "yt" }),
    task("soon", { goalId: "yt", scheduleKind: ScheduleKind.ALL_DAY, startDate: "2026-12-14", endDate: "2026-12-14" }),
    task("other", { goalId: "x" }),
    task("gone", { goalId: "yt", deletedAt: at("2026-12-12") }),
    task("dropped", { goalId: "yt", status: TaskStatus.WONT_DO, completedAt: at("2026-12-12") }),
    done("d10", "2026-12-10"),
    done("d12", "2026-12-12"),
    done("d6", "2026-12-06"),
    done("old", "2026-12-01"),
    task("now", { goalId: "yt", status: TaskStatus.DONE }),
  ];

  it("open ones by date, unscheduled last; then those done in the last 7 days, newest first", () => {
    const s = stepsOf(tasks, "yt", today, ZONE);
    expect(s.open.map((t) => t.id)).toEqual(["soon", "later", "undated"]);
    expect(s.done.map((t) => t.id)).toEqual(["now", "d12", "d10"]);
  });

  it("reads a completion the server stamped to the microsecond (a fraction of a millisecond is no instant)", () => {
    const stamped = task("micro", { goalId: "yt", status: TaskStatus.DONE, completedAt: create(TimestampSchema, { seconds: BigInt(today * 86400 + 3600), nanos: 123456000 }) });
    expect(stepsOf([stamped], "yt", today, ZONE).done.map((t) => t.id)).toEqual(["micro"]);
  });
});

describe("linkable", () => {
  const ts = create(TimestampSchema, { seconds: 1n });

  it("offers a live open task, unlinked or a step of another goal, backlog included", () => {
    expect(linkable(task("a", {}), "yt")).toBe(true);
    expect(linkable(task("b", { goalId: "other" }), "yt")).toBe(true);
    expect(linkable(task("c", { status: TaskStatus.BACKLOG }), "yt")).toBe(true);
  });

  it("never offers a step of this goal, a closed task, a note or a deleted task", () => {
    expect(linkable(task("a", { goalId: "yt" }), "yt")).toBe(false);
    expect(linkable(task("b", { status: TaskStatus.DONE }), "yt")).toBe(false);
    expect(linkable(task("c", { status: TaskStatus.WONT_DO }), "yt")).toBe(false);
    expect(linkable(task("d", { status: TaskStatus.NOTE }), "yt")).toBe(false);
    expect(linkable(task("e", { deletedAt: ts }), "yt")).toBe(false);
  });
});

describe("recentMomentum", () => {
  it("reports today's gain, falls back to this week's gain, and hides on flat or negative movement", () => {
    const g = goal("yt", { startValue: 0, startDate: "2026-12-01", targetValue: 10000 });
    expect(recentMomentum(g, [], "2026-12-15", L)).toBeUndefined();
    expect(recentMomentum(g, [goalCheckin("c1", "yt", { date: "2026-12-15", value: 17 })], "2026-12-15", L)).toBe("+17 today");
    expect(recentMomentum(g, [goalCheckin("c1", "yt", { date: "2026-12-12", value: 100 }), goalCheckin("c2", "yt", { date: "2026-12-15", value: 140 })], "2026-12-15", L)).toBe("+40 today");
    expect(recentMomentum(g, [goalCheckin("c1", "yt", { date: "2026-12-05", value: 100 }), goalCheckin("c2", "yt", { date: "2026-12-12", value: 250 })], "2026-12-15", L)).toBe("+150 this week");
    expect(recentMomentum(g, [goalCheckin("c1", "yt", { date: "2026-12-01", value: 100 })], "2026-12-15", L)).toBeUndefined();
    expect(recentMomentum(weight, [goalCheckin("w1", "w", { date: "2026-12-15", value: 90.5 })], "2026-12-15", L)).toBe("−1.5 today");
  });

  it("the value a goal opened with is no gain: a check-in on the start day is where the count begins", () => {
    const g = goal("yt", { startValue: 0, startDate: "2026-12-15", targetValue: 5000 });
    const opened = goalCheckin("c1", "yt", { date: "2026-12-15", value: 1200 });
    expect(recentMomentum(g, [opened], "2026-12-15", L)).toBeUndefined();
    expect(recentMomentum(g, [opened], "2026-12-17", L)).toBeUndefined();
    expect(recentMomentum(g, [opened, goalCheckin("c2", "yt", { date: "2026-12-17", value: 1250 })], "2026-12-17", L)).toBe("+50 today");
    expect(recentMomentum(g, [opened, goalCheckin("c2", "yt", { date: "2026-12-17", value: 1250 })], "2026-12-18", L)).toBe("+50 this week");
  });
});

describe("percentLabel and rate", () => {
  it("a start that moved but rounds to nothing is <1 %, not 0 %", () => {
    expect(percentLabel(0)).toBe("0%");
    expect(percentLabel(0.0017)).toBe("<1%");
    expect(percentLabel(0.455)).toBe("46%");
  });

  it("a rate keeps no false precision: whole from 100, one decimal from 10, two below", () => {
    expect(rate(1828.57)).toBe(1829);
    expect(rate(-12.34)).toBe(-12.3);
    expect(rate(-0.9)).toBe(-0.9);
    expect(rate(0.254)).toBe(0.25);
  });
});
