import { describe, expect, it } from "vitest";
import { CURSOR_PX, resizeCursor } from "./cursor-size";

// A theme's pointer as its sheet writes it: an SVG drawn at the medium size (26 px) with its click point.
const arrow = `url("data:image/svg+xml,%3Csvg xmlns=%22http%3A//www.w3.org/2000/svg%22 width=%2226%22 height=%2226%22 viewBox=%220 0 32 32%22%3E%3C/svg%3E") 3 2, auto`;
const hand = `url("data:image/svg+xml,%3Csvg xmlns=%22http%3A//www.w3.org/2000/svg%22 width=%2226%22 height=%2226%22 viewBox=%220 0 32 32%22%3E%3C/svg%3E") 13 13, pointer`;

describe("cursor size", () => {
  it("names three sizes, medium the size the themes draw", () => {
    expect(CURSOR_PX).toEqual({ small: 20, medium: 26, big: 32 });
  });

  it("resizes a theme's pointer: its width and height, and its click point with it", () => {
    expect(resizeCursor(arrow, 32)).toBe(arrow.replace("width=%2226%22 height=%2226%22", "width=%2232%22 height=%2232%22").replace(") 3 2, auto", ") 4 2, auto"));
    expect(resizeCursor(hand, 20)).toBe(hand.replace("width=%2226%22 height=%2226%22", "width=%2220%22 height=%2220%22").replace(") 13 13, pointer", ") 10 10, pointer"));
  });

  it("leaves the system's cursors and anything it cannot read alone", () => {
    expect(resizeCursor("auto", 32)).toBeUndefined();
    expect(resizeCursor("pointer", 20)).toBeUndefined();
    expect(resizeCursor(`url("data:image/svg+xml,x") 1 1, auto`, 32)).toBeUndefined();
  });

});
