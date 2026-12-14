import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { isValidKey, keyBetween } from "./order";

// The shared corpus `proto/testdata/order/between.json` binds this `keyBetween` to the server's
// `planner.KeyBetween` (server/internal/planner/order_corpus_test.go): every `{a, b, want}` is
// valid input (a < b, valid keys; null is an open end), so the two ports place a new row alike.
interface Case {
  a: string | null;
  b: string | null;
  want: string;
}
const cases = (JSON.parse(readFileSync(resolve(import.meta.dirname, "../../../../proto/testdata/order/between.json"), "utf8")) as { cases: Case[] }).cases;

describe("order/between.json", () => {
  it("has the corpus the plan asks for", () => {
    expect(cases.length).toBeGreaterThanOrEqual(30);
  });

  it.each(cases.map((c) => [`${JSON.stringify(c.a)} .. ${JSON.stringify(c.b)}`, c] as const))("keyBetween %s", (_, c) => {
    expect(keyBetween(c.a, c.b)).toBe(c.want);
    expect(isValidKey(c.want)).toBe(true);
    if (c.a !== null) expect(c.want > c.a).toBe(true);
    if (c.b !== null) expect(c.want < c.b).toBe(true);
  });
});
