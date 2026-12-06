import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { RepeatMode } from "../core/pb/todopia/sync/v1/entities_pb";
import { epochDayOfIso, instantOfMs, isoOfEpochDay } from "../core/time";
import { repeating } from "../../../test/sync-fixtures";
import { futureOccurrences, occurrenceSchedule, seriesOf } from "./repeat";

// The occurrence corpus (M5c spec §4.2, A33, A34; ADR 0018): the instants of a timed series'
// occurrences across DST gaps and overlaps, which the server's `planner/series` reads too, so both
// sides put every occurrence (and so every reminder) at the same instant.

interface Case {
  name: string;
  rule: string;
  mode: "due" | "completion";
  tz: string;
  start: string;
  end: string;
  exdates: string[];
  occurrences: { date: string; start: string; end: string }[];
}

const cases = (
  JSON.parse(readFileSync(resolve(import.meta.dirname, "../../../../proto/testdata/recurrence/occurrences.json"), "utf8")) as { cases: Case[] }
).cases;

describe("occurrences.json through the series of a timed fixture task", () => {
  it("has the corpus the plan asks for", () => {
    expect(cases.length).toBeGreaterThanOrEqual(16);
    expect(new Set(cases.map((c) => c.tz))).toEqual(new Set(["Europe/Berlin", "America/New_York", "Australia/Lord_Howe", "Asia/Kolkata"]));
  });

  it.each(cases.map((c) => [c.name, c]))("%s", (_, c) => {
    const t = repeating(
      "t",
      c.rule,
      { kind: "timed", startAt: instantOfMs(Date.parse(c.start)), endAt: instantOfMs(Date.parse(c.end)), tz: c.tz },
      { repeatMode: c.mode === "completion" ? RepeatMode.COMPLETION : RepeatMode.DUE, exdates: c.exdates },
    );
    const s = seriesOf(t);
    expect(s, "a series").toBeDefined();
    // The current occurrence first, then up to 6 more (a two-year window is plenty for the corpus).
    const days = [s!.anchor, ...futureOccurrences(s!, s!.anchor + 1, s!.anchor + 2 * 366).slice(0, 6)];
    expect(days.map(isoOfEpochDay)).toEqual(c.occurrences.map((o) => o.date));
    for (const o of c.occurrences) {
      const sch = occurrenceSchedule(s!, epochDayOfIso(o.date)!);
      expect(sch.kind, o.date).toBe("timed");
      if (sch.kind !== "timed") continue;
      expect([sch.startAt.toString(), sch.endAt.toString()], o.date).toEqual([o.start, o.end]);
    }
  });
});
