import { describe, expect, it } from "vitest";
import { type Draw, firstDraw, LEVELS, makeGovernor } from "./quality";

// How much of the surf is drawn: chosen by a timed frame, then taken away while frames come late, so that a laptop's
// graphics gets a ride and not a slide show.

/** `seconds` a frame until the governor speaks, at most `most` frames. */
function until(g: ReturnType<typeof makeGovernor>, seconds: number, d: Draw, most = 400) {
  for (let i = 0; i < most; i++) {
    const r = g.frame(seconds, d.level, d.squeeze);
    if (r) return r;
  }
  return null;
}

describe("firstDraw", () => {
  it("gives a fast machine the highest level, a slow one the lowest, a very slow one fewer pixels", () => {
    expect(firstDraw(2)).toEqual({ level: LEVELS.length - 1, squeeze: 1 });
    expect(firstDraw(10)).toEqual({ level: 1, squeeze: 1 });
    expect(firstDraw(20)).toEqual({ level: 0, squeeze: 1 });
    expect(firstDraw(60).level).toBe(0);
    expect(firstDraw(60).squeeze).toBeLessThan(1);
  });
});

describe("the governor", () => {
  it("leaves a ride at 60 frames alone", () => {
    expect(until(makeGovernor(), 1 / 60, { level: 2, squeeze: 1 })).toBeNull();
  });

  it("takes a level, then pixels, and gives up only when nothing is left and it is still no game", () => {
    const g = makeGovernor();
    let d: Draw = { level: 2, squeeze: 1 };
    const seen: Draw[] = [];
    for (let i = 0; i < 20; i++) {
      const r = until(g, 1 / 12, d);
      if (r === "stop") {
        expect(seen.slice(0, 2).map((s) => s.level)).toEqual([1, 0]);
        expect(d.squeeze).toBeLessThanOrEqual(0.4);
        return;
      }
      seen.push((d = r!));
    }
    throw new Error("never stopped");
  });

  it("keeps a slow but playable ride at its lowest", () => {
    expect(until(makeGovernor(), 1 / 30, { level: 0, squeeze: 0.3 })).toBeNull();
  });

  it("does not take a pause for a slow machine", () => {
    expect(until(makeGovernor(), 3, { level: 2, squeeze: 1 })).toBeNull();
  });
});
