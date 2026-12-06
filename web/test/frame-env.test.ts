import { describe, expect, it } from "vitest";
import { idleVerdict } from "./frame-env";

describe("idleVerdict", () => {
  it("calls a sample with every frame at a vsync steady: the budget's miss is the page's work", () => {
    const v = idleVerdict([16.7, 16.6, 16.8, 16.7]);
    expect(v).toMatch(/^idle rAF steady \(4 frames, p50 16\.7 ms, max 16\.8 ms\)/);
    expect(v).toContain("the page's own work");
  });

  it("calls a sample with one missed vsync loaded: the run says nothing about the budget", () => {
    const v = idleVerdict([16.7, 33.4, 16.6, 16.7]);
    expect(v).toMatch(/^idle rAF missed 1 of 4 vsyncs \(4 frames, p50 16\.7 ms, max 33\.4 ms\)/);
    expect(v).toContain("says nothing about the budget");
  });

  it("calls a 30 fps sample loaded", () => {
    expect(idleVerdict(Array.from({ length: 30 }, () => 33.3))).toMatch(/^idle rAF missed 30 of 30 vsyncs/);
  });

  it("calls an empty sample throttled", () => {
    expect(idleVerdict([])).toMatch(/^idle rAF: no frame/);
  });
});
