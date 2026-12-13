import { create } from "@bufbuild/protobuf";
import { TimestampSchema } from "@bufbuild/protobuf/wkt";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { goal, goalCheckin } from "../../../test/sync-fixtures";
import { crossed, formatCompact, formatFull, goalNumbers, readCheckins, suggestMilestones, type GoalNumbers } from "./goal-math";

// The shared corpus (goals spec §5): `numbers.json` binds `goalNumbers`, `readCheckins` and `crossed`,
// `milestones.json` `suggestMilestones` and the two formatters; the phones' ports read the same files.

const corpus = (name: string) => JSON.parse(readFileSync(resolve(import.meta.dirname, `../../../../proto/testdata/goals/${name}`), "utf8"));

interface GoalJson { startValue: number; startDate: string; targetValue: number; deadline: string; milestones: number[] }
interface CheckinJson { date: string; value: number }
interface NumbersCase { name: string; goal: GoalJson; checkins: CheckinJson[]; today: string; expect: Record<string, unknown> }
interface RowJson { id: string; date: string; value: number; createdAt?: string }
const numbers = corpus("numbers.json") as { tolerance: number; cases: NumbersCase[]; readCheckins: { name: string; rows: RowJson[]; points: CheckinJson[] }[]; crossed: { name: string; goal: GoalJson; from: number; to: number; is: number[] }[] };
const milestones = corpus("milestones.json") as {
  suggest: { name: string; start: number; target: number; is: number[] }[];
  format: { value: number; prefix: string; locale: string; compact: string; full: string }[];
};

const ts = (iso: string) => create(TimestampSchema, { seconds: BigInt(Math.floor(Date.parse(iso) / 1000)), nanos: 0 });
const goalOf = (j: GoalJson) => goal("g", j);
const near = (a: unknown, b: unknown, key: string) => {
  if (typeof b === "number") expect(Math.abs((a as number) - b), `${key}: ${String(a)} vs ${b}`).toBeLessThanOrEqual(numbers.tolerance);
  else expect(a, key).toEqual(b);
};

describe("numbers.json", () => {
  it("has the corpus the plan asks for", () => {
    const names = numbers.cases.map((c) => c.name);
    for (const n of ["up-behind", "up-ahead", "on-track", "down-behind", "down-ahead", "no-deadline", "deadline-today", "deadline-passed", "created-today", "pace-away", "reached"]) expect(names).toContain(n);
  });

  it.each(numbers.cases.map((c) => [c.name, c] as const))("%s", (_n, c) => {
    const n = goalNumbers(goalOf(c.goal), readCheckins(c.checkins.map((k, i) => goalCheckin(`c${i}`, "g", { ...k, createdAt: ts("2026-01-01T00:00:00Z") }))), c.today) as unknown as Record<string, unknown>;
    for (const [k, v] of Object.entries(c.expect)) {
      if (k === "status") {
        const s = n.status as GoalNumbers["status"] & Record<string, unknown>;
        for (const [sk, sv] of Object.entries(v as Record<string, unknown>)) expect(s[sk], `status.${sk}`).toEqual(sv);
      } else near(n[k], v, k);
    }
    for (const k of Object.keys(n)) if (!(k in c.expect) && typeof n[k] === "number") expect(Number.isFinite(n[k]), k).toBe(true);
    for (const k of ["per30", "neededPerMonth", "avgPerMonth", "plan", "monthsLeft", "forecast"]) if (!(k in c.expect)) expect(n[k], `${k} absent`).toBeUndefined();
  });
});

describe("numbers.json readCheckins", () => {
  it.each(numbers.readCheckins.map((c) => [c.name, c] as const))("%s", (_n, c) => {
    const rows = c.rows.map((r) => goalCheckin(r.id, "g", { date: r.date, value: r.value, ...(r.createdAt ? { createdAt: ts(r.createdAt) } : {}) }));
    expect(readCheckins(rows)).toEqual(c.points);
    expect(readCheckins([...rows].reverse())).toEqual(c.points);
  });
});

describe("numbers.json crossed", () => {
  it.each(numbers.crossed.map((c) => [c.name, c] as const))("%s", (_n, c) => {
    expect(crossed(goalOf(c.goal), c.from, c.to)).toEqual(c.is);
  });
});

describe("milestones.json", () => {
  it.each(milestones.suggest.map((c) => [c.name, c] as const))("suggest %s", (_n, c) => {
    expect(suggestMilestones(c.start, c.target)).toEqual(c.is);
  });
  it.each(milestones.format.map((c) => [`${c.prefix}${c.value} ${c.locale}`, c] as const))("format %s", (_n, c) => {
    expect(formatCompact(c.value, c.prefix, c.locale)).toBe(c.compact);
    expect(formatFull(c.value, c.prefix, c.locale)).toBe(c.full);
  });
});
