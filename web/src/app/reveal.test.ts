import { describe, expect, it } from "vitest";
import { revealQuery } from "./reveal";

const ID = "019a8f3c-1d2e-7b4a-9c5d-6e7f8091a2b3";

describe("revealQuery (M5c R24)", () => {
  it("reads the task and its occurrence", () => {
    expect(revealQuery(`?task=${ID}&occ=2026-11-23`)).toEqual({ id: ID, occurrence: "2026-11-23" });
    expect(revealQuery(`?task=${ID}`)).toEqual({ id: ID });
  });

  it("drops an occurrence that is not a YYYY-MM-DD date", () => {
    for (const occ of ["", "2026-11-2", "23.11.2026", "2026-11-23T10:00", "x"]) expect(revealQuery(`?task=${ID}&occ=${occ}`)).toEqual({ id: ID });
  });

  it("is undefined without a UUID task", () => {
    expect(revealQuery("")).toBeUndefined();
    expect(revealQuery("?occ=2026-11-23")).toBeUndefined();
    expect(revealQuery("?task=abc&occ=2026-11-23")).toBeUndefined();
    expect(revealQuery(`?task=${ID}x`)).toBeUndefined();
    expect(revealQuery("?task=../settings")).toBeUndefined();
  });

  it("ignores other parameters", () => {
    expect(revealQuery(`?linked=google&task=${ID}&utm=1`)).toEqual({ id: ID });
  });
});
