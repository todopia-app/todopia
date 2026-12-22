import { jsWork } from "../../../../test/js-work";
import { expect, it } from "vitest";
import { focusTarget } from "./focus";

it("the next row for the focus is found in one pass, however long the list", () => {
  const ids = Array.from({ length: 100_000 }, (_, i) => `t:${i}`);
  const next = ids.filter((id) => id !== "t:50000");
  expect(jsWork(() => expect(focusTarget(ids, next, "t:50000")).toBe("t:50001"))).toBeLessThanOrEqual(30);
  // None of its kind is left: every row is asked once.
  const others = [...ids.slice(1).map((id) => `l:${id}`), "t:0"];
  const work = jsWork(() => expect(focusTarget(others, others.slice(0, -1), "t:0")).toBeUndefined());
  expect(work).toBeLessThanOrEqual(400_000); // 300 000
});
