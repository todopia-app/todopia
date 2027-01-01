import { describe, expect, it, vi } from "vitest";
import { Op, type LifeRecord } from "../core/pb/todopia/sync/v1/entities_pb";
import { rebase, type Mutation } from "../sync";
import { lifeRecord, ts } from "../../../test/sync-fixtures";
import { Book } from "./book";
import { deviceCurrency, lifePreferences, setCurrency, setLifeName, setLivingSky } from "./preferences";

// The pages' few settings, read and written without their planner, from the same records.

const engineWith = (...rows: LifeRecord[]) => {
  const lifeRecords = new Map(rows.map((row) => [row.id, row]));
  return {
    lifeRecords,
    take(m: Mutation | null) {
      if (m) lifeRecords.set(m.id, rebase(lifeRecords.get(m.id), [{ ...m, clientMutId: "m" }]) as LifeRecord);
      return m;
    },
    /** What the pages make of the same records. */
    pages() {
      const { name, currency, live } = new Book({ engine: { lifeRecords, onChange: () => () => {}, onHide: () => () => {} }, write: () => true }).state;
      return { name, currency, livingSky: live };
    },
  };
};

describe("the pages' settings", () => {
  it("have a value before anything is written: no name, the money of this place, a sky that follows the clock", () => {
    const e = engineWith();
    expect(lifePreferences(e)).toEqual({ name: "", currency: deviceCurrency(), livingSky: true });
    expect(e.pages()).toEqual(lifePreferences(e));
  });

  it("are written to the pages' documents, once", () => {
    const e = engineWith();
    expect(e.take(setLifeName(e, `  ${"A".repeat(80)}  `))).toMatchObject({ op: Op.CREATE });
    expect(e.take(setCurrency(e, "PLN"))).toMatchObject({ op: Op.CREATE });
    expect(e.take(setLivingSky(e, false))).toMatchObject({ op: Op.UPDATE });
    expect(lifePreferences(e)).toEqual({ name: "A".repeat(60), currency: "PLN", livingSky: false });
    expect([setLifeName(e, "A".repeat(60)), setCurrency(e, "PLN"), setLivingSky(e, false)]).toEqual([null, null, null]);
    expect(e.lifeRecords.size).toBe(2);
    expect(e.pages()).toEqual(lifePreferences(e));
  });

  it("keep what else a document says", () => {
    const e = engineWith(lifeRecord("p", "doc", "profile", { name: "Aria", welcomed: true, later: 1 }));
    e.take(setLifeName(e, "Noor"));
    expect(JSON.parse(e.lifeRecords.get("p")!.data)).toEqual({ name: "Noor", welcomed: true, later: 1 });
  });

  it("say the same as the pages when only one of them was ever chosen", () => {
    vi.stubGlobal("navigator", { language: "de-DE", languages: ["de-DE"] });
    try {
      const e = engineWith();
      expect(lifePreferences(e).currency).toBe("EUR");
      e.take(setLivingSky(e, false));
      expect(lifePreferences(e)).toEqual({ name: "", currency: "EUR", livingSky: false });
      expect(e.pages()).toEqual(lifePreferences(e));
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("read the later of two documents, and nothing from one that is broken", () => {
    const e = engineWith(lifeRecord("a", "doc", "profile", { name: "Late" }, { updatedAt: ts(2) }), lifeRecord("b", "doc", "profile", { name: "Early" }, { updatedAt: ts(1) }), lifeRecord("s", "doc", "settings", "{no", { updatedAt: ts(1) }));
    expect(lifePreferences(e)).toMatchObject({ name: "Late", livingSky: true });
    const odd = engineWith(lifeRecord("s", "doc", "settings", { currency: "XXX", live: "maybe" }), lifeRecord("p", "doc", "profile", [1]));
    expect(lifePreferences(odd)).toEqual({ name: "", currency: deviceCurrency(), livingSky: true });
  });
});
