import { describe, expect, it } from "vitest";
import { BARS, peaks, shape } from "./waveform";

describe("peaks (M5d A25)", () => {
  it("a sine burst gives 48 values, 255 at the loudest bucket, the rest relative to it", () => {
    const n = 48_000;
    const s = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      // Quiet everywhere, a loud burst in bucket 30 (of 48: samples 30 000 - 30 999).
      const burst = i >= 30_000 && i < 31_000 ? 0.9 : 0.1;
      s[i] = burst * Math.sin(i / 7);
    }
    const p = peaks([s]);
    expect(p).toBeInstanceOf(Uint8Array);
    expect(p).toHaveLength(48);
    expect(Math.max(...p)).toBe(255);
    expect(p.indexOf(255)).toBe(30);
    expect(p[0]).toBeGreaterThan(0);
    expect(p[0]).toBeLessThan(60);
  });

  it("reads the chunks as one stream, in order; a negative swing counts like a positive one", () => {
    const a = new Float32Array(24).fill(0.1);
    const b = new Float32Array(24).fill(-0.5);
    const p = peaks([a, b], 2);
    expect([...p]).toEqual([51, 255]);
  });

  it("fewer samples than buckets still gives n values; silence and no samples give zeros", () => {
    expect([...peaks([Float32Array.of(0.5, 1)], 4)]).toEqual([128, 128, 255, 255]);
    expect([...peaks([new Float32Array(100)], 3)]).toEqual([0, 0, 0]);
    expect(peaks([], 48)).toHaveLength(48);
    expect(Math.max(...peaks([], 48))).toBe(0);
  });
});

describe("shape", () => {
  it("draws the stored peaks as bar heights in per cent, never below a visible minimum", () => {
    const h = shape(Uint8Array.of(0, 128, 255), 3);
    expect(h).toHaveLength(3);
    expect(h[0]).toBeGreaterThanOrEqual(8);
    expect(h[2]).toBe(100);
  });

  it("a row with no stored waveform is a flat, quiet line of 48 bars", () => {
    const h = shape(undefined);
    expect(h).toHaveLength(BARS);
    expect(new Set(h).size).toBe(1);
    expect(shape(new Uint8Array(0))).toHaveLength(BARS);
  });

  it("resamples a waveform of another length", () => {
    expect(shape(new Uint8Array(96).fill(255))).toHaveLength(BARS);
  });
});
