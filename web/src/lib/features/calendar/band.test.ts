import { describe, expect, it } from "vitest";
import { bandHits, type Box } from "./band";

// The rubber band's hit test (multi-selection spec §6.2): the boxes a rectangle intersects, in input order.

const box = (key: string, left: number, top: number, right: number, bottom: number): Box => ({ key, left, top, right, bottom });
const boxes = [box("a", 0, 0, 10, 10), box("b", 20, 0, 30, 10), box("c", 0, 20, 10, 30), box("d", 20, 20, 30, 30)];

describe("bandHits", () => {
  it("answers the boxes the rectangle overlaps, in input order", () => {
    expect(bandHits({ left: 5, top: 5, right: 25, bottom: 8 }, boxes)).toEqual(["a", "b"]);
    expect(bandHits({ left: 25, top: 25, right: 5, bottom: 5 }, boxes)).toEqual([]); // not normalised: an inverted rectangle is empty
    expect(bandHits({ left: 5, top: 5, right: 25, bottom: 25 }, [...boxes].reverse())).toEqual(["d", "c", "b", "a"]);
  });

  it("counts a box whose edge the rectangle touches", () => {
    expect(bandHits({ left: 10, top: 10, right: 20, bottom: 20 }, boxes)).toEqual(["a", "b", "c", "d"]);
    expect(bandHits({ left: 30, top: 0, right: 40, bottom: 5 }, boxes)).toEqual(["b"]);
  });

  it("hits nothing it does not overlap", () => {
    expect(bandHits({ left: 11, top: 11, right: 19, bottom: 19 }, boxes)).toEqual([]);
    expect(bandHits({ left: 31, top: 0, right: 40, bottom: 30 }, boxes)).toEqual([]);
    expect(bandHits({ left: 0, top: 0, right: 30, bottom: 30 }, [])).toEqual([]);
  });

  it("a zero-size rectangle hits nothing, even inside a box", () => {
    expect(bandHits({ left: 5, top: 5, right: 5, bottom: 5 }, boxes)).toEqual([]);
    expect(bandHits({ left: 5, top: 5, right: 25, bottom: 5 }, boxes)).toEqual([]);
    expect(bandHits({ left: 5, top: 5, right: 5, bottom: 25 }, boxes)).toEqual([]);
  });
});
