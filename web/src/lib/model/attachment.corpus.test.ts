import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { attachmentRefs } from "./attachment";

// The shared corpus (M5d spec §4.2, A3): the server's `planner/attachment.Refs` and this scan agree
// on every case of `proto/testdata/attachments/refs.json`.

interface Case {
  name: string;
  md: string;
  refs: string[];
}
const cases = JSON.parse(readFileSync(resolve(import.meta.dirname, "../../../../proto/testdata/attachments/refs.json"), "utf8")) as Case[];

describe("attachmentRefs corpus", () => {
  it("is not empty", () => expect(cases.length).toBeGreaterThan(10));
  for (const c of cases) {
    it(c.name, () => expect(attachmentRefs(c.md)).toEqual(c.refs));
  }
});
