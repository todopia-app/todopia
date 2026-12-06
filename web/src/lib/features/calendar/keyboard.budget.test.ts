import { describe, expect, it } from "vitest";
import { readingOrder, type OrderGridItem, type OrderHeaderItem } from "./keyboard";

// Budget of M4c spec §11.2: `readingOrder` of a 7-day window holding 500 items <= 1 ms p95 (it is
// derived again whenever a visible day's cards or the header change). 68 cards a day (overlapping,
// 15 to 120 minutes, out of start order as the day's grid gives them) and 24 header bars, some
// running in from before the window.

const FROM = 20_000;
const DAYS = 7;

function seed(): { header: OrderHeaderItem[]; days: OrderGridItem[][] } {
  const days: OrderGridItem[][] = [];
  for (let d = 0; d < DAYS; d++) {
    const cards: OrderGridItem[] = [];
    for (let k = 0; k < 68; k++) {
      const start = (k * 97 + d * 13) % (24 * 60 - 120);
      cards.push({ id: `c${d}-${k}`, startMin: start, endMin: start + 15 + (k % 8) * 15 });
    }
    days.push(cards);
  }
  const header: OrderHeaderItem[] = [];
  for (let k = 0; k < 24; k++) header.push({ id: `b${k}`, from: FROM - 2 + (k % 9), to: FROM + (k % 9), lane: k % 4 });
  return { header, days };
}

const p = (times: number[]) => {
  times.sort((a, b) => a - b);
  return { p50: times[Math.floor(times.length / 2)]!, p95: times[Math.floor(times.length * 0.95)]!, max: times.at(-1)! };
};

describe("calendar keyboard budgets", () => {
  it("readingOrder of a 7-day window with 500 items <= 1 ms p95 (500 runs)", () => {
    const { header, days } = seed();
    const gridOf = (d: number) => days[d - FROM] ?? [];
    let n = 0;
    for (let i = 0; i < 50; i++) n = readingOrder(FROM, FROM + DAYS - 1, header, gridOf).length; // warm-up
    expect(n).toBe(68 * DAYS + 24);
    const times: number[] = [];
    for (let i = 0; i < 500; i++) {
      const t0 = performance.now();
      readingOrder(FROM, FROM + DAYS - 1, header, gridOf);
      times.push(performance.now() - t0);
    }
    const { p50, p95, max } = p(times);
    console.log(`[budget] readingOrder (${n} items, ${DAYS} days): p50=${p50.toFixed(3)} ms p95=${p95.toFixed(3)} ms max=${max.toFixed(3)} ms`);
    expect(p95).toBeLessThanOrEqual(1);
  });
});
