import { describe, expect, it } from "vitest";
import { ListKind } from "../core/pb/todopia/sync/v1/entities_pb";
import { fakeEngine } from "../../../test/commands-fixtures";
import { list, ts } from "../../../test/sync-fixtures";
import { filterLists, listEntries, type ListEntry } from "./list-filter";

const entries: ListEntry[] = [
  { id: "inbox", name: "Inbox", path: [], depth: 1 },
  { id: "work", name: "Work", path: [], depth: 1 },
  { id: "plans", name: "Plans", path: ["Work"], depth: 2 },
  { id: "home", name: "Home", path: [], depth: 1 },
  { id: "home-plans", name: "Plans", path: ["Home"], depth: 2 },
];
const ids = (xs: ListEntry[]) => xs.map((e) => e.id);

describe("filterLists", () => {
  it("returns every entry in order for an empty or blank query", () => {
    expect(ids(filterLists(entries, ""))).toEqual(ids(entries));
    expect(ids(filterLists(entries, "  "))).toEqual(ids(entries));
  });

  it("matches a case-insensitive substring of the name", () => {
    expect(ids(filterLists(entries, "WOR"))).toEqual(["work"]);
    expect(ids(filterLists(entries, "lan"))).toEqual(["plans", "home-plans"]);
    expect(ids(filterLists(entries, "o"))).toEqual(["inbox", "work", "home"]);
  });

  it("keeps the order and the path of the matches, and matches the name only", () => {
    const out = filterLists(entries, "plans");
    expect(out.map((e) => e.path)).toEqual([["Work"], ["Home"]]);
    expect(filterLists(entries, "Work").map((e) => e.id)).toEqual(["work"]);
  });

  it("returns nothing when nothing matches", () => {
    expect(filterLists(entries, "zzz")).toEqual([]);
  });
});

describe("listEntries", () => {
  it("lists the Inbox first, then live lists depth-first with their path and depth", () => {
    const e = fakeEngine({
      lists: [
        list("inbox", { kind: ListKind.INBOX, sortKey: "a0", name: "Inbox" }),
        list("b", { sortKey: "b", name: "B" }),
        list("a", { sortKey: "a", name: "A" }),
        list("a1", { parentId: "a", sortKey: "a", name: "A1" }),
        list("a1x", { parentId: "a1", sortKey: "a", name: "A1x" }),
        list("gone", { parentId: "a", sortKey: "b", name: "Gone", deletedAt: ts(1) }),
      ],
      tasks: [],
    });
    expect(listEntries(e)).toEqual([
      { id: "inbox", name: "Inbox", path: [], depth: 1 },
      { id: "a", name: "A", path: [], depth: 1 },
      { id: "a1", name: "A1", path: ["A"], depth: 2 },
      { id: "a1x", name: "A1x", path: ["A", "A1"], depth: 3 },
      { id: "b", name: "B", path: [], depth: 1 },
    ]);
  });
});
