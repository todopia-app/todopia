import { describe, expect, it } from "vitest";
import { isIdle } from "./idle";

// The app's mascot stops drawing once nothing has moved for `idleStopMs` (spec: 2000 ms); the landing never stops.

describe("isIdle", () => {
  it("is idle once 2000 ms have passed still and everything has settled", () => {
    expect(isIdle({ now: 5000, lastActivity: 3000, settled: true, idleStopMs: 2000 })).toBe(true);
    expect(isIdle({ now: 4999, lastActivity: 3000, settled: true, idleStopMs: 2000 })).toBe(false);
  });

  it("is not idle while a spring, a spin or an expression still moves", () => {
    expect(isIdle({ now: 9000, lastActivity: 0, settled: false, idleStopMs: 2000 })).toBe(false);
  });

  it("is never idle without idleStopMs (the landing)", () => {
    expect(isIdle({ now: 1e9, lastActivity: 0, settled: true, idleStopMs: undefined })).toBe(false);
  });
});
