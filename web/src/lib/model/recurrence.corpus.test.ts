import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { RepeatMode } from "../core/pb/todopia/sync/v1/entities_pb";
import { epochDayOfIso, isoOfEpochDay } from "../core/time";
import { repeating } from "../../../test/sync-fixtures";
import { addInterval, formatRule, nextDate, parseRule } from "./recurrence";
import { futureOccurrences, nextStart, seriesOf } from "./repeat";

// The shared corpus (M5b spec §11.1, plan R2; ADR 0017 §2): `parse.json` binds this parser to the
// server's (`planner/recurrence`), `expand.json` the expansion M5c must reproduce. Here both go
// through the public model: rules through `parseRule` / `formatRule`, expansions through a fixture
// task's `seriesOf` (COUNT relative to the current occurrence, UNTIL, exdates, the mode).

const corpus = (name: string) => JSON.parse(readFileSync(resolve(import.meta.dirname, `../../../../proto/testdata/recurrence/${name}`), "utf8"));

const parse = corpus("parse.json") as { valid: string[]; invalid: { rule: string; why: string }[] };

interface Case {
  name: string;
  rule: string;
  mode: "due" | "completion";
  anchor: string;
  exdates: string[];
  future: string[];
  next: { after: string; is: string | null }[];
  addInterval: { from: string; is: string }[];
}
const expand = (corpus("expand.json") as { cases: Case[] }).cases;
const day = (iso: string) => epochDayOfIso(iso)!;

describe("parse.json", () => {
  it("has the corpus the plan asks for", () => {
    expect(parse.valid.length).toBeGreaterThanOrEqual(30);
    expect(parse.invalid.length).toBeGreaterThanOrEqual(40);
  });

  it.each(parse.valid)("accepts %s and formats it back", (s) => {
    const r = parseRule(s);
    expect(r).not.toBeNull();
    expect(formatRule(r!)).toBe(s);
  });

  it.each(parse.invalid.map((c) => [c.rule, c.why]))("refuses %j (%s)", (s) => {
    expect(parseRule(s)).toBeNull();
  });
});

describe("expand.json through the series of a fixture task", () => {
  it("has the corpus the plan asks for", () => {
    expect(expand.length).toBeGreaterThanOrEqual(25);
  });

  it.each(expand.map((c) => [c.name, c]))("%s", (_, c) => {
    const t = repeating("t", c.rule, c.anchor, {
      repeatMode: c.mode === "completion" ? RepeatMode.COMPLETION : RepeatMode.DUE,
      exdates: c.exdates,
    });
    const s = seriesOf(t);
    expect(s, "a series").toBeDefined();
    const anchor = day(c.anchor);
    expect(s!.anchor).toBe(anchor);
    // The first ≤ 8 occurrences after the anchor; a 50-year window (every 4 years on 29 Feb needs 36).
    expect(futureOccurrences(s!, anchor + 1, anchor + 50 * 366).slice(0, 8).map(isoOfEpochDay)).toEqual(c.future);
    for (const n of c.next) expect(nextDate(s!.rule, s!.anchor, day(n.after)), `next after ${n.after}`).toBe(n.is === null ? undefined : day(n.is));
    if (c.mode === "due") {
      // The advance target is the first future occurrence (undefined when the series ends at the current one).
      expect(nextStart(s!, anchor)).toBe(c.future.length > 0 ? day(c.future[0]!) : undefined);
      for (const a of c.addInterval) expect(isoOfEpochDay(addInterval(s!.rule, day(a.from))), `from ${a.from}`).toBe(a.is);
    } else {
      for (const a of c.addInterval) expect(isoOfEpochDay(nextStart(s!, day(a.from))!), `from ${a.from}`).toBe(a.is);
    }
  });
});
