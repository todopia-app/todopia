import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  axisOf,
  dayHeight,
  hiddenWhole,
  IDENTITY,
  isIdentity,
  minuteAt,
  nextVisible,
  nightLabel,
  nightPieces,
  pieceOf,
  place,
  sameAxis,
  STRIP_PX,
  stripCount,
  validNight,
  visibleMin,
  yAt,
} from "./time-axis";

type Check = {
  m?: number;
  y?: number;
  px?: number;
  start?: number;
  end?: number;
  place?: { vis: number; strips: number };
  minuteAt?: { minute: number; piece?: number };
  hiddenWhole?: number | null;
  nextVisible?: number;
  a?: number;
  b?: number;
  validNight?: boolean;
  axis?: { pieces: number[][]; collapsed: boolean };
  hour12?: boolean;
  nightLabel?: string;
};
type Case = { name: string; hidden: boolean; start: number; end: number; open: boolean; checks: Check[] };

const cases: Case[] = JSON.parse(
  readFileSync(resolve(import.meta.dirname, "../../../../proto/testdata/time-axis/cases.json"), "utf8"),
);

describe("the time-axis corpus (proto/testdata/time-axis/cases.json)", () => {
  for (const c of cases) {
    it(c.name, () => {
      const a = axisOf({ hidden: c.hidden, start: c.start, end: c.end }, c.open);
      for (const k of c.checks) {
        const shapes = [
          k.place,
          k.minuteAt,
          "hiddenWhole" in k ? 1 : undefined,
          k.nextVisible,
          k.validNight,
          k.axis,
          k.nightLabel,
        ].filter((x) => x !== undefined).length;
        expect(shapes, `an unrecognised check: ${JSON.stringify(k)}`).toBe(1);
        if (k.validNight !== undefined) expect(validNight(k.a!, k.b!), `validNight ${k.a}-${k.b}`).toBe(k.validNight);
        if (k.axis) expect({ pieces: a.pieces.map((p) => [p.from, p.to]), collapsed: a.collapsed }).toEqual(k.axis);
        if (k.nightLabel !== undefined) expect(nightLabel(c.start, c.end, k.hour12!)).toBe(k.nightLabel);
        if (k.place) expect(place(a, k.m!), `place ${k.m}`).toEqual(k.place);
        if (k.minuteAt) {
          const got = minuteAt(a, k.y!, k.px!);
          expect(got.minute, `minuteAt ${k.y}`).toBeCloseTo(k.minuteAt.minute, 6);
          expect(got.piece, `piece at ${k.y}`).toBe(k.minuteAt.piece);
        }
        if ("hiddenWhole" in k) expect(hiddenWhole(a, k.start!, k.end!), `hiddenWhole ${k.start}-${k.end}`).toBe(k.hiddenWhole);
        if (k.nextVisible !== undefined) expect(nextVisible(a, k.m!), `nextVisible ${k.m}`).toBe(k.nextVisible);
      }
    });
  }
});

describe("time axis", () => {
  it("sameAxis: equal pieces and collapsed state, whatever the object", () => {
    const night = { hidden: true, start: 60, end: 420 };
    expect(sameAxis(axisOf(night, false), axisOf({ ...night }, false))).toBe(true);
    expect(sameAxis(axisOf(night, false), axisOf(night, true))).toBe(false);
    expect(sameAxis(axisOf(night, false), axisOf({ ...night, end: 480 }, false))).toBe(false);
    expect(sameAxis(axisOf({ hidden: true, start: 1380, end: 420 }, false), axisOf({ hidden: true, start: 1380, end: 0 }, false))).toBe(false);
    expect(sameAxis(IDENTITY, axisOf({ ...night, hidden: false }, false))).toBe(true);
  });

  it("minuteAt inverts yAt outside the strips and is monotonic", () => {
    for (const [s, e] of [[60, 420], [1380, 420], [0, 480], [1320, 0]] as const) {
      const a = axisOf({ hidden: true, start: s, end: e }, false);
      let prev = -1;
      for (let m = 0; m <= 1440; m++) {
        const y = yAt(a, m, 0.8);
        expect(y).toBeGreaterThanOrEqual(prev);
        prev = y;
        if (pieceOf(a, m) === null) expect(minuteAt(a, y, 0.8).minute).toBeCloseTo(m, 6);
        else {
          const got = minuteAt(a, y, 0.8);
          expect(got.minute).toBeCloseTo(m, 6);
          expect(got.piece).toBe(pieceOf(a, m));
        }
      }
      expect(dayHeight(a, 0.8)).toBeCloseTo(visibleMin(a) * 0.8 + stripCount(a) * STRIP_PX, 6);
    }
  });

  it("open and identity axes are linear", () => {
    const open = axisOf({ hidden: true, start: 60, end: 420 }, true);
    for (const a of [IDENTITY, open, axisOf({ hidden: false, start: 60, end: 420 }, false)]) {
      expect(isIdentity(a)).toBe(true);
      for (let m = 0; m <= 1440; m += 15) expect(yAt(a, m, 0.8)).toBeCloseTo(m * 0.8, 6);
      expect(dayHeight(a, 0.8)).toBeCloseTo(1440 * 0.8, 6);
      expect(stripCount(a)).toBe(0);
      expect(pieceOf(a, 100)).toBeNull();
    }
  });

  it("a collapsed axis is not the identity", () => {
    const a = axisOf({ hidden: true, start: 60, end: 420 }, false);
    expect(isIdentity(a)).toBe(false);
    expect(visibleMin(a)).toBe(1080);
    expect(stripCount(a)).toBe(1);
    expect(pieceOf(a, 60)).toBe(0);
    expect(pieceOf(a, 419)).toBe(0);
    expect(pieceOf(a, 420)).toBeNull();
  });

  it("nightPieces: one or two pieces, never an empty one", () => {
    expect(nightPieces(60, 420)).toEqual([{ from: 60, to: 420 }]);
    expect(nightPieces(1380, 420)).toEqual([{ from: 0, to: 420 }, { from: 1380, to: 1440 }]);
    expect(nightPieces(1320, 0)).toEqual([{ from: 1320, to: 1440 }]);
    expect(nightPieces(0, 480)).toEqual([{ from: 0, to: 480 }]);
  });
});
