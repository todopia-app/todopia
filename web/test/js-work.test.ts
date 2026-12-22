import { jsWork } from "./js-work";
import { describe, expect, it } from "vitest";
import { prepareRows } from "../src/lib/search/fuzzy";

const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ text: `Go to list ${i % 10}` }));

describe("jsWork", () => {
  it("counts the same work the same, every time", () => {
    const count = () => {
      const r = rows(200);
      return jsWork(() => prepareRows(r));
    };
    const first = count();
    expect(first).toBeGreaterThan(200);
    for (const again of [count(), count(), count()]) expect(Math.abs(again / first - 1)).toBeLessThan(0.03);
  });

  it("counts twice the rows as twice the work", () => {
    const [a, b] = [rows(200), rows(400)];
    prepareRows(rows(10));
    const once = jsWork(() => prepareRows(a));
    const twice = jsWork(() => prepareRows(b));
    expect(twice / once).toBeCloseTo(2, 1);
  });

  it("counts only what ran inside it", () => {
    prepareRows(rows(500));
    expect(jsWork(() => {})).toBe(0);
  });
});
