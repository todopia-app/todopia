import { jsWork } from "../../../test/js-work";
import { expect, it } from "vitest";
import { snippet } from "./highlight";

it("a snippet stops scanning once its window is filled", () => {
  const of = (words: number) => jsWork(() => expect(snippet(`needle ${"x ".repeat(words)}`, ["needle"])!.ranges).toEqual([[0, 6]]));
  of(100); // compiled
  const short = of(100);
  expect(short).toBeLessThanOrEqual(240); // 179
  expect(of(100_000), "a text a thousand times longer").toBeLessThanOrEqual(short * 1.2);
});
