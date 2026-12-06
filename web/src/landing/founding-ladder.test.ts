import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { foundingText, LADDER, ladderBars, ladderState, type BarKind, type LadderState } from "./founding-ladder";

// The shared corpus: the billing step's Go port runs the same cases.
type Case = { name: string; sold: number; state: LadderState; bars: [number, BarKind][] };
const cases = JSON.parse(
  readFileSync(resolve(import.meta.dirname, "../../../proto/testdata/founding-ladder/cases.json"), "utf8"),
) as Case[];

describe("ladderState and ladderBars (the shared corpus)", () => {
  it.each(cases.map((c) => [c.name, c] as const))("%s", (_, c) => {
    const state = ladderState(c.sold);
    expect(state).toEqual(c.state);
    expect(ladderBars(state).map((b) => [b.price, b.kind])).toEqual(c.bars);
  });
});

describe("ladderState", () => {
  it.each([-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])("rejects a sales count of %s", (sold) => {
    expect(() => ladderState(sold)).toThrow(RangeError);
  });

  it.each([
    ["a cap off the steps", { ...LADDER, capPrice: 150 }],
    ["too few tiers for the chart", { ...LADDER, capPrice: 99 }],
    ["seats that never reach the cap", { ...LADDER, seats: 250 }],
    ["a tier of no seats", { ...LADDER, perTier: 0 }],
  ])("rejects a config with %s", (_, config) => {
    expect(() => ladderState(0, config)).toThrow(RangeError);
  });
});

describe("foundingText", () => {
  it("formats the launch state for the page", () => {
    expect(foundingText(ladderState(0))).toEqual({ price: "$49", next: "$59", left: "25", of: "25", "per-tier": "25", step: "$10" });
  });

  it("has no next price at the cap, and counts the cap's seats", () => {
    expect(foundingText(ladderState(250))).toMatchObject({ price: "$149", next: "", left: "250", of: "250" });
    expect(foundingText(ladderState(499))).toMatchObject({ left: "1", of: "250" });
  });
});
