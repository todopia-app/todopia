import { describe, expect, it } from "vitest";
import { axisOf, IDENTITY } from "../../../model/time-axis";
import { dayHidden, hiddenCounts, totalHidden } from "./night-counts";

// The night strip's counts ("Hide the night", spec 2026-11-30 §2, §8 cases 1–8): per day and per collapsed piece, the
// items wholly inside it (tasks open, done or won't do, virtual occurrences, external events: whatever the day's grid
// lists), by their real minutes; an item crossing an edge or spanning the piece is drawn, not counted.

const night = (start: number, end: number, open = false) => axisOf({ hidden: true, start, end }, open);
const item = (startMin: number, endMin: number, o: { event?: true; virtual?: true; done?: boolean; wontDo?: boolean } = {}) => ({
  startMin,
  endMin,
  ...o,
});

describe("dayHidden", () => {
  it("counts the items wholly inside each piece, by their real minutes", () => {
    const items = [
      item(120, 180), // inside
      item(60, 420), // exactly the piece: inside
      item(410, 420), // short, ends at the night's end: inside
      item(200, 200), // zero length: inside
      item(30, 180), // crosses the top edge: drawn
      item(30, 480), // spans the piece: drawn
      item(400, 500), // crosses the bottom edge: drawn
      item(420, 480), // starts at the night's end: drawn
      item(540, 600),
    ];
    expect(dayHidden(items, night(60, 420))).toEqual([4]);
  });

  it("counts tasks open, done and won't do, virtual occurrences and external events alike", () => {
    const items = [item(120, 150), item(130, 160, { done: true }), item(140, 170, { wontDo: true }), item(150, 180, { virtual: true }), item(160, 190, { event: true })];
    expect(dayHidden(items, night(60, 420))).toEqual([5]);
  });

  it("a wrapped night counts each piece on its own; an item over midnight is a header bar, never in the day's list", () => {
    const items = [item(120, 180), item(1400, 1430), item(1380, 1440), item(1300, 1400)];
    expect(dayHidden(items, night(1380, 420))).toEqual([1, 2]);
  });

  it("answers null when nothing is hidden, and for an open night or the identity", () => {
    expect(dayHidden([item(540, 600)], night(60, 420))).toBeNull();
    expect(dayHidden([], night(60, 420))).toBeNull();
    expect(dayHidden([item(120, 180)], night(60, 420, true))).toBeNull();
    expect(dayHidden([item(120, 180)], IDENTITY)).toBeNull();
  });
});

describe("hiddenCounts", () => {
  it("maps each day with hidden items to its counts per piece; days without any are left out", () => {
    const counts = hiddenCounts(
      [
        [10, [item(120, 180), item(1400, 1420)]],
        [11, [item(540, 600)]],
        [12, [item(0, 30), item(10, 20)]],
      ],
      night(1380, 420),
    );
    expect([...counts.keys()]).toEqual([10, 12]);
    expect(counts.get(10)).toEqual([1, 1]);
    expect(counts.get(12)).toEqual([2, 0]);
    expect(totalHidden(counts)).toBe(4);
  });

  it("is empty for the identity", () => {
    expect(hiddenCounts([[10, [item(120, 180)]]], IDENTITY).size).toBe(0);
    expect(totalHidden(new Map())).toBe(0);
  });
});
