import { describe, expect, it } from "vitest";
import { roofOf, type Tower } from "./city";

const tower = (roof: Tower["roof"]): Tower => ({ x: 10, width: 80, top: 100, light: "#ffffff", roof });

describe("the line of a roof", () => {
  it("runs from wall to wall over every kind of roof, and not down the walls", () => {
    expect(roofOf(tower("flat"))).toBe("M10 100H90");
    expect(roofOf(tower("mast"))).toBe("M10 100H90");
    expect(roofOf(tower("slope"))).toBe("M10 118L90 100");
    expect(roofOf(tower("step"))).toBe("M10 100H24V84H38V70H70V88H90");
  });
});
