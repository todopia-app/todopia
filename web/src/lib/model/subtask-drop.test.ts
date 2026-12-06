import { describe, expect, it } from "vitest";
import { resolveSubtaskDrop } from "./subtask-drop";

const H = 32;
/** y inside row `i`, `f` of the way down it. */
const at = (i: number, f: number) => (i + f) * H;
const NONE = { target: { kind: "none" }, indicator: { kind: "none" } };

describe("resolveSubtaskDrop", () => {
  // The parent's children in sibling order, open and closed together as the sidebar shows them (owner 2026-11-24):
  // s1, done d1, s2, s3.
  const rows = [{ id: "s1" }, { id: "d1" }, { id: "s2" }, { id: "s3" }];
  const place = { listId: "work", parentTaskId: "p" };
  const drop = (id: string, y: number) => resolveSubtaskDrop(rows, id, y, H, place);
  const move = (index: number, before: string | null) => ({ kind: "task-move", listId: "work", parentTaskId: "p", index, before });
  const line = (beforeRow: number) => ({ kind: "line", beforeRow, depth: 0 });

  it("the nearest row boundary is the slot; the target is before the row there, the index the slot without the moved row", () => {
    expect(drop("s1", at(2, 0.6))).toEqual({ target: move(2, "s3"), indicator: line(3) });
    expect(drop("s1", at(1, 0.6))).toEqual({ target: move(1, "s2"), indicator: line(2) });
    expect(drop("s3", at(0, 0.2))).toEqual({ target: move(0, "s1"), indicator: line(0) });
    expect(drop("s3", at(1, 0.4)).target).toEqual(move(1, "d1"));
  });

  it("the end of the list is before null", () => {
    expect(drop("s1", at(3, 0.9))).toEqual({ target: move(3, null), indicator: line(4) });
    expect(drop("s1", 100 * H)).toEqual({ target: move(3, null), indicator: line(4) }); // past the last row: clamped to the end
  });

  it("a closed row drags like an open one, and an open row lands between closed ones", () => {
    expect(drop("d1", at(3, 0.8))).toEqual({ target: move(3, null), indicator: line(4) });
    expect(drop("d1", at(0, 0.2))).toEqual({ target: move(0, "s1"), indicator: line(0) });
    expect(drop("s3", at(1, 0.2))).toEqual({ target: move(1, "d1"), indicator: line(1) });
  });

  it("its own place is none, either side of its row", () => {
    expect(drop("s2", at(2, 0.2))).toEqual(NONE);
    expect(drop("s2", at(2, 0.8))).toEqual(NONE);
    expect(drop("s2", at(1, 0.8))).toEqual(NONE);
    expect(drop("s3", at(3, 0.5))).toEqual(NONE); // already the last row
  });

  it("an unknown row is no source; outside the list (NaN, above) is none", () => {
    expect(drop("nope", at(0, 0.2))).toEqual(NONE);
    expect(drop("s1", Number.NaN)).toEqual(NONE);
    expect(drop("s3", -5)).toEqual(NONE);
  });

  it("copy: the moved row counts and may be the before; its own slot is allowed", () => {
    const copy = (id: string, y: number) => resolveSubtaskDrop(rows, id, y, H, place, true);
    expect(copy("s1", at(2, 0.6))).toEqual({ target: move(3, "s3"), indicator: line(3) });
    expect(copy("s3", at(0, 0.2))).toEqual({ target: move(0, "s1"), indicator: line(0) });
    // Its own slot, either side of its row: a target, not none.
    expect(copy("s2", at(2, 0.2)).target).toEqual(move(2, "s2"));
    expect(copy("s2", at(2, 0.8)).target).toEqual(move(3, "s3"));
    expect(copy("s3", at(3, 0.5)).target).toEqual(move(4, null));
    // An unknown row, and outside the list, stay none.
    expect(copy("nope", at(0, 0.2))).toEqual(NONE);
    expect(copy("s1", -5)).toEqual(NONE);
  });
});
