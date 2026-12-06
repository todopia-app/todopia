import { describe, expect, it } from "vitest";
import { createGesture, MOVE_THRESHOLD, TOUCH_HOLD_MS, TOUCH_SLOP } from "./gesture";

const down = (pointer: "mouse" | "pen" | "touch" = "mouse", x = 100, y = 100, t = 0) =>
  ({ type: "down", x, y, t, pointer }) as const;

describe("gesture, mouse and pen", () => {
  it("stays a press under the threshold, starts past it, then drags relative to the down point", () => {
    const g = createGesture();
    expect(g.send(down())).toEqual({ kind: "none" });
    expect(g.state).toBe("pressing");
    expect(g.send({ type: "move", x: 103, y: 100, t: 10 })).toEqual({ kind: "none" });
    expect(g.send({ type: "move", x: 105, y: 100, t: 20 })).toEqual({ kind: "start", x: 105, y: 100 });
    expect(g.state).toBe("dragging");
    expect(g.send({ type: "move", x: 110, y: 130, t: 30 })).toEqual({ kind: "drag", x: 110, y: 130, dx: 10, dy: 30 });
  });

  it("measures the threshold as a distance, not per axis", () => {
    const g = createGesture();
    g.send(down("pen"));
    expect(g.send({ type: "move", x: 103, y: 103, t: 1 })).toMatchObject({ kind: "start" }); // 4.24 px
    expect(MOVE_THRESHOLD).toBe(4);
  });

  it("a release while pressing is a click, while dragging a drop", () => {
    const g = createGesture();
    g.send(down());
    expect(g.send({ type: "up", x: 100, y: 100, t: 5 })).toEqual({ kind: "click" });
    expect(g.state).toBe("idle");
    g.send(down());
    g.send({ type: "move", x: 120, y: 100, t: 10 });
    expect(g.send({ type: "up", x: 130, y: 140, t: 20 })).toEqual({ kind: "drop", x: 130, y: 140 });
    expect(g.state).toBe("idle");
  });

  it("cancel while dragging cancels; while pressing or idle it is silent; the next press works", () => {
    const g = createGesture();
    g.send(down());
    g.send({ type: "move", x: 120, y: 100, t: 10 });
    expect(g.send({ type: "cancel" })).toEqual({ kind: "cancel" });
    expect(g.state).toBe("idle");
    expect(g.send({ type: "move", x: 130, y: 100, t: 11 })).toEqual({ kind: "none" });
    g.send(down());
    expect(g.send({ type: "cancel" })).toEqual({ kind: "none" });
    expect(g.state).toBe("idle");
    expect(g.send({ type: "cancel" })).toEqual({ kind: "none" });
    expect(g.send({ type: "up", x: 1, y: 1, t: 1 })).toEqual({ kind: "none" });
  });

  it("ignores a second down during a press", () => {
    const g = createGesture();
    g.send(down("mouse", 100, 100));
    expect(g.send(down("mouse", 500, 500))).toEqual({ kind: "none" });
    expect(g.send({ type: "move", x: 110, y: 100, t: 1 })).toMatchObject({ kind: "start" });
    expect(g.send({ type: "move", x: 112, y: 100, t: 2 })).toMatchObject({ dx: 12 });
  });

  it("a tick does nothing for a mouse", () => {
    const g = createGesture();
    g.send(down("mouse", 100, 100, 0));
    expect(g.send({ type: "tick", t: 1000 })).toEqual({ kind: "none" });
    expect(g.state).toBe("pressing");
  });
});

describe("gesture, touch", () => {
  it("moving past the slop before the hold is a scroll, back to idle", () => {
    const g = createGesture();
    g.send(down("touch"));
    expect(g.send({ type: "move", x: 100, y: 108, t: 50 })).toEqual({ kind: "none" }); // exactly the slop
    expect(g.send({ type: "move", x: 100, y: 109, t: 60 })).toEqual({ kind: "scroll" });
    expect(g.state).toBe("idle");
    expect(g.send({ type: "move", x: 100, y: 150, t: 70 })).toEqual({ kind: "none" });
    expect(TOUCH_SLOP).toBe(8);
  });

  it("the hold starts the drag on the tick, then moves drag", () => {
    const g = createGesture();
    g.send(down("touch", 100, 100, 1000));
    expect(g.send({ type: "tick", t: 1000 + TOUCH_HOLD_MS - 1 })).toEqual({ kind: "none" });
    expect(g.state).toBe("pressing");
    expect(g.send({ type: "move", x: 102, y: 101, t: 1100 })).toEqual({ kind: "none" });
    expect(g.send({ type: "tick", t: 1000 + TOUCH_HOLD_MS })).toEqual({ kind: "start", x: 102, y: 101 });
    expect(g.state).toBe("dragging");
    expect(g.send({ type: "move", x: 140, y: 160, t: 1400 })).toEqual({ kind: "drag", x: 140, y: 160, dx: 40, dy: 60 });
    expect(g.send({ type: "up", x: 140, y: 160, t: 1500 })).toEqual({ kind: "drop", x: 140, y: 160 });
  });

  it("a move after the hold elapsed starts the drag even when the tick was late or the finger slid", () => {
    const g = createGesture();
    g.send(down("touch", 100, 100, 0));
    expect(g.send({ type: "move", x: 130, y: 100, t: TOUCH_HOLD_MS })).toEqual({ kind: "start", x: 130, y: 100 });
  });

  it("a tap is a click", () => {
    const g = createGesture();
    g.send(down("touch"));
    expect(g.send({ type: "up", x: 100, y: 100, t: 80 })).toEqual({ kind: "click" });
  });
});

describe("gesture, touch without a hold (hold: false)", () => {
  it("starts after the 4 px threshold like a mouse, never scrolls, and a tick does nothing", () => {
    const g = createGesture();
    expect(g.send({ type: "down", x: 100, y: 100, t: 0, pointer: "touch", hold: false })).toEqual({ kind: "none" });
    expect(g.send({ type: "tick", t: TOUCH_HOLD_MS * 2 })).toEqual({ kind: "none" });
    expect(g.state).toBe("pressing");
    expect(g.send({ type: "move", x: 100, y: 104, t: 10 })).toEqual({ kind: "none" });
    expect(g.send({ type: "move", x: 100, y: 120, t: 20 })).toEqual({ kind: "start", x: 100, y: 120 });
    expect(g.send({ type: "move", x: 100, y: 140, t: 30 })).toEqual({ kind: "drag", x: 100, y: 140, dx: 0, dy: 40 });
  });

  it("a long fast move is a drag, not a scroll; a tap is a click", () => {
    const g = createGesture();
    g.send({ type: "down", x: 100, y: 100, t: 0, pointer: "touch", hold: false });
    expect(g.send({ type: "move", x: 100, y: 160, t: 5 })).toEqual({ kind: "start", x: 100, y: 160 });
    g.send({ type: "up", x: 100, y: 160, t: 9 });
    g.send({ type: "down", x: 100, y: 100, t: 20, pointer: "touch", hold: false });
    expect(g.send({ type: "up", x: 100, y: 100, t: 400 })).toEqual({ kind: "click" });
  });

  it("the hold is the default: the next touch press holds again", () => {
    const g = createGesture();
    g.send({ type: "down", x: 100, y: 100, t: 0, pointer: "touch", hold: false });
    g.send({ type: "cancel" });
    g.send(down("touch", 100, 100, 1000));
    expect(g.send({ type: "move", x: 100, y: 110, t: 1010 })).toEqual({ kind: "scroll" });
  });
});
