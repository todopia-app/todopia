import { jsWork } from "../../../../test/js-work";
import { describe, expect, it } from "vitest";
import { readingOrder, type OrderGridItem, type OrderHeaderItem } from "./keyboard";

// `readingOrder` is derived again whenever a visible day's cards or the header change. A 7-day window: 68 overlapping
// cards a day, out of start order as the day's grid gives them, and 24 header bars, some running in from before it.
const FROM = 20_000;
const DAYS = 7;

function seed(cards: number): { header: OrderHeaderItem[]; days: OrderGridItem[][] } {
  const days = Array.from({ length: DAYS }, (_, d) =>
    Array.from({ length: cards }, (_, k) => {
      const start = (k * 97 + d * 13) % (24 * 60 - 120);
      return { id: `c${d}-${k}`, startMin: start, endMin: start + 15 + (k % 8) * 15 };
    }),
  );
  const header = Array.from({ length: 24 }, (_, k) => ({ id: `b${k}`, from: FROM - 2 + (k % 9), to: FROM + (k % 9), lane: k % 4 }));
  return { header, days };
}

describe("readingOrder's work", () => {
  it("grows with the items, not with their square", () => {
    const work = (cards: number) => {
      const { header, days } = seed(cards);
      const read = () => readingOrder(FROM, FROM + DAYS - 1, header, (d) => days[d - FROM] ?? []);
      expect(read()).toHaveLength(cards * DAYS + 24);
      return jsWork(read);
    };
    const [half, full] = [work(34), work(68)];
    expect.soft(full).toBeLessThanOrEqual(800);
    expect.soft(full / half).toBeLessThan(2.5);
  });
});
