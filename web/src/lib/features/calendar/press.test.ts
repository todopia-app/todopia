import { describe, expect, it } from "vitest";
import { SINK_MAX, SINK_PX, sinkScale } from "./press";

describe("sinkScale", () => {
  it("moves a box in by SINK_PX a side, whatever its length: a zoomed-in card as little as a short one", () => {
    for (const size of [133, 1079, 1440, 4000]) {
      expect((size * (1 - sinkScale(size))) / 2).toBeCloseTo(SINK_PX, 9);
    }
  });

  it("shrinks a short side by at most SINK_MAX (a bar's height, a 15-minute card)", () => {
    expect(sinkScale(24)).toBe(1 - SINK_MAX);
    expect(sinkScale(15)).toBe(1 - SINK_MAX);
    expect(sinkScale((2 * SINK_PX) / SINK_MAX)).toBeCloseTo(1 - SINK_MAX, 12);
  });

  it("an unlaid-out box (0 px) does not sink", () => {
    expect(sinkScale(0)).toBe(1);
  });
});
