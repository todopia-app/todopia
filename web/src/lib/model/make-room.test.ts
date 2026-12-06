import { describe, expect, it } from "vitest";
import { makeRoom } from "./make-room";

const none = () => false;

describe("makeRoom", () => {
  it("opens a free place before the at-th item: the items from there move one slot down, one slot appended", () => {
    expect(makeRoom([0, 24, 48], none, 1, 72)).toEqual({ gap: 24, to: [0, 48, 72] });
    expect(makeRoom([0, 24], none, 0, 48)).toEqual({ gap: 0, to: [24, 48] });
    expect(makeRoom([0, 24], none, 2, 48)).toEqual({ gap: 48, to: [0, 24] });
  });

  it("an empty sequence: the free place is the appended slot", () => {
    expect(makeRoom([], none, 0, 30)).toEqual({ gap: 30, to: [] });
  });

  it("a lifted item's slot is reused: the others close up, the free place opens among them", () => {
    // c (index 2) lifted and put before b: b takes c's slot
    expect(makeRoom([0, 24, 48], (i) => i === 2, 1, 72)).toEqual({ gap: 24, to: [0, 48, undefined] });
    // a lifted and put after b: b rises into a's slot
    expect(makeRoom([0, 24, 48], (i) => i === 0, 1, 72)).toEqual({ gap: 24, to: [undefined, 0, 48] });
  });

  it("a lifted block of several items closes up when no free place opens", () => {
    expect(makeRoom([0, 1, 2, 3, 4], (i) => i === 1 || i === 2, undefined, 5)).toEqual({ gap: undefined, to: [0, undefined, undefined, 1, 2] });
  });

  it("a lifted block with a free place further down", () => {
    expect(makeRoom([0, 1, 2, 3, 4], (i) => i === 1 || i === 2, 2, 5)).toEqual({ gap: 2, to: [0, undefined, undefined, 1, 3] });
  });

  it("a free place of several slots: the lifted block's hole moves to where it will land", () => {
    // rows 1-2 (a task and its subtask) lifted and put after row 4: rows 3-4 rise into the hole
    expect(makeRoom([0, 1, 2, 3, 4, 5], (i) => i === 1 || i === 2, 3, 6, 2)).toEqual({ gap: 3, to: [0, undefined, undefined, 1, 2, 5] });
    // put back where it was: nothing moves
    expect(makeRoom([0, 1, 2, 3], (i) => i === 1 || i === 2, 1, 4, 2)).toEqual({ gap: 1, to: [0, undefined, undefined, 3] });
  });

  it("slots need not be even (header lanes in a column can skip a lane)", () => {
    expect(makeRoom([24, 72], none, 1, 96)).toEqual({ gap: 72, to: [24, 96] });
  });
});
