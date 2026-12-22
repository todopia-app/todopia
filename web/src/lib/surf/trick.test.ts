import { describe, expect, it } from "vitest";
import { TAU, trick } from "./trick";

// What a jump is called and worth, by the turns it ended with.
describe("trick", () => {
  it("a plain jump is nothing", () => {
    expect(trick(0.2, 0.3, 0, 0)).toEqual({ name: "", points: 0 });
  });
  it("names flips by their way and number, turns by their degrees", () => {
    expect(trick(TAU, 0, 0, 0).name).toBe("Backflip");
    expect(trick(-2 * TAU, 0, 0, 0).name).toBe("Double frontflip");
    expect(trick(0, -Math.PI, 0, 0).name).toBe("180");
    expect(trick(TAU, TAU, 0, 0).name).toBe("Cork 360");
  });
  it("adds the grab, and a grab alone counts", () => {
    expect(trick(TAU, 0, 1, 1).name).toBe("Backflip, nose grab");
    expect(trick(0, 0, 1, 2).name).toBe("Tail grab");
    expect(trick(TAU, 0, 1, 1).points).toBeGreaterThan(trick(TAU, 0, 0, 0).points);
  });
  it("more turns are worth more than as many single ones", () => {
    expect(trick(2 * TAU, 0, 0, 0).points).toBeGreaterThan(2 * trick(TAU, 0, 0, 0).points);
  });
});
