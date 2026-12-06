import { describe, expect, it } from "vitest";
import { bigFrame, homeBox, inPlayZone, inTouchZone, isSpin, shrink, shrinkTransform, wideBox, type Box } from "./mascot-geometry";

// The app mascot's geometry (spec, Behaviour and Touch): a 46 px stage on the logo's 28 px slot; the big frame
// 320 px at logo + (64, 72), fitted to the window with 24 px margins; the whole canvas (the frame grown 40 % per side)
// takes clicks; the big layout is drawn small by a transform; the play zone keeps it open.

const home: Box = { x: 7, y: -1, s: 46 };

describe("homeBox", () => {
  it("is 46 px centred on the slot", () => {
    expect(homeBox({ left: 20, top: 8, width: 28, height: 28 })).toEqual({ x: 11, y: -1, s: 46 });
  });
});

describe("bigFrame", () => {
  it("is 320 px at the logo + (64, 72) on a 1280×800 window", () => {
    expect(bigFrame(home, { w: 1280, h: 800 })).toEqual({ x: 71, y: 71, s: 320 });
  });

  it("stays 320 on a 375×667 phone, pulled left to keep 24 px from the right edge", () => {
    expect(bigFrame(home, { w: 375, h: 667 })).toEqual({ x: 31, y: 71, s: 320 });
  });

  it("is 272 on a 320×568 phone, with 24 px margins", () => {
    expect(bigFrame(home, { w: 320, h: 568 })).toEqual({ x: 24, y: 71, s: 272 });
  });

  it("is at most half the window's height", () => {
    expect(bigFrame(home, { w: 1280, h: 400 }).s).toBe(200);
  });
});

describe("wideBox and the shrink", () => {
  const frame: Box = { x: 71, y: 71, s: 320 };

  it("the wide box is the frame grown by 40 % on every side", () => {
    expect(wideBox(frame)).toEqual({ x: 71 - 128, y: 71 - 128, s: 576 });
  });

  it("the shrink maps the wide box onto the small canvas around the home stage", () => {
    const wide = wideBox(frame);
    const { tx, ty, k } = shrink(home, wide, frame);
    // With transform-origin 0 0 the wide box's corner lands at (wide + t), its side at side × k.
    expect(wide.x + tx).toBeCloseTo(home.x - 0.4 * 46);
    expect(wide.y + ty).toBeCloseTo(home.y - 0.4 * 46);
    expect(wide.s * k).toBeCloseTo(1.8 * 46);
    expect(shrinkTransform(home, wide, frame)).toBe(`translate(${tx}px, ${ty}px) scale(${k})`);
  });
});

describe("inPlayZone", () => {
  const frame: Box = { x: 71, y: 71, s: 320 };

  it("the logo's corner, the left edge and the bar above the mascot are in the zone", () => {
    expect(inPlayZone({ x: 20, y: 20 }, frame)).toBe(true);
    expect(inPlayZone({ x: 3, y: 300 }, frame)).toBe(true);
    expect(inPlayZone({ x: 300, y: 5 }, frame)).toBe(true);
  });

  it("a point past the quadrant but within the frame's side of the centre is in it", () => {
    expect(inPlayZone({ x: 520, y: 100 }, frame)).toBe(true);
  });

  it("far right and down is out", () => {
    expect(inPlayZone({ x: 560, y: 100 }, frame)).toBe(false);
    expect(inPlayZone({ x: 900, y: 700 }, frame)).toBe(false);
  });
});

describe("inTouchZone", () => {
  // A phone has no "leaving": a tap closes the big mode unless it lands on the mascot's frame (grown by 10 %).
  const frame: Box = { x: 31, y: 71, s: 320 };

  it("a tap on the frame or just around it is play", () => {
    expect(inTouchZone({ x: 191, y: 231 }, frame)).toBe(true);
    expect(inTouchZone({ x: 31 - 30, y: 231 }, frame)).toBe(true);
  });

  it("a tap on the dimmed app around it is not", () => {
    expect(inTouchZone({ x: 31 - 40, y: 231 }, frame)).toBe(false);
    expect(inTouchZone({ x: 191, y: 71 + 320 + 40 }, frame)).toBe(false);
  });
});

describe("isSpin", () => {
  it("a press that moved more than 6 px is a spin", () => {
    expect(isSpin(6, 0)).toBe(false);
    expect(isSpin(5, 4)).toBe(true);
  });
});
