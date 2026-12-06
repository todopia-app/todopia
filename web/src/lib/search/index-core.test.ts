import { describe, expect, it } from "vitest";
import { createIndexCore, type IndexCore, type IndexDoc } from "./index-core";

/** A document; `tags` are tag ids, named by `named` (a tag `g-x` is named `x`). */
const doc = (id: string, title: string, description = "", tags: string[] = [], over: Partial<IndexDoc> = {}): IndexDoc => ({
  id,
  title,
  description,
  tagIds: tags,
  done: false,
  completedAt: 0,
  archived: false,
  ...over,
});
/** A core whose tags `g-<name>` are live with that name. */
const withTags = (...names: string[]): IndexCore => {
  const core = createIndexCore();
  core.tags(names.map((n) => ({ id: `g-${n}`, name: n })), []);
  return core;
};
const ids = (core: IndexCore, q: string, limit = 20) => core.query(q, [], limit, limit).open.map((h) => h.id);

describe("index core", () => {
  it("finds a task by a title word and by a prefix", () => {
    const core = createIndexCore();
    core.upsert([doc("a", "Buy groceries"), doc("b", "Call the dentist")]);
    expect(ids(core, "groceries")).toEqual(["a"]);
    expect(ids(core, "groc")).toEqual(["a"]);
    expect(ids(core, "den")).toEqual(["b"]);
  });

  it("requires every term (AND)", () => {
    const core = createIndexCore();
    core.upsert([doc("a", "Buy milk"), doc("b", "Buy bread and milk"), doc("c", "Bread")]);
    expect(ids(core, "buy milk").sort()).toEqual(["a", "b"]);
    expect(ids(core, "milk bread")).toEqual(["b"]);
  });

  it("fuzzy matches (edit distance 1) only from 4 characters", () => {
    const core = createIndexCore();
    core.upsert([doc("a", "Meeting notes"), doc("b", "Cat photo")]);
    expect(ids(core, "meting")).toEqual(["a"]); // missing letter, 6 chars
    expect(ids(core, "notez")).toEqual(["a"]); // wrong letter, 5 chars
    expect(ids(core, "catt")).toEqual(["b"]); // 4 chars, prefix + fuzzy
    expect(ids(core, "cxt")).toEqual([]); // 3 chars: no fuzzy
    expect(ids(core, "cot")).toEqual([]);
  });

  it("does not fuzzy match at distance 2", () => {
    const core = createIndexCore();
    core.upsert([doc("a", "Meeting")]);
    expect(ids(core, "mtng")).toEqual([]);
  });

  it("finds by tag and by description", () => {
    const core = withTags("finance", "home");
    core.upsert([
      doc("a", "Plan", "the quarterly budget review", ["g-finance"]),
      doc("b", "Other", "", ["g-home"]),
    ]);
    expect(ids(core, "finance")).toEqual(["a"]);
    expect(ids(core, "budget")).toEqual(["a"]);
    expect(ids(core, "home")).toEqual(["b"]);
  });

  it("ranks title above tag above description", () => {
    const core = withTags("rocket");
    core.upsert([
      doc("desc", "Zzz", "rocket"),
      doc("tag", "Zzz", "", ["g-rocket"]),
      doc("title", "rocket", ""),
    ]);
    expect(ids(core, "rocket")).toEqual(["title", "tag", "desc"]);
  });

  it("splits on punctuation", () => {
    const core = createIndexCore();
    core.upsert([doc("a", "e-mail, phone/sms")]);
    expect(ids(core, "mail")).toEqual(["a"]);
    expect(ids(core, "sms")).toEqual(["a"]);
  });

  it("normalizes terms: case, accents, ё, й", () => {
    const core = createIndexCore();
    core.upsert([doc("a", "Ёлка"), doc("b", "Йод"), doc("c", "Café crème")]);
    expect(ids(core, "ЕЛКА")).toEqual(["a"]);
    expect(ids(core, "иод")).toEqual(["b"]);
    expect(ids(core, "cafe creme")).toEqual(["c"]);
    expect(ids(core, "CAFÉ")).toEqual(["c"]);
  });

  it("upsert replaces a document already present", () => {
    const core = withTags("oldtag", "newtag");
    core.upsert([doc("a", "old title", "", ["g-oldtag"])]);
    core.upsert([doc("a", "new title", "", ["g-newtag"])]);
    expect(ids(core, "old")).toEqual([]);
    expect(ids(core, "oldtag")).toEqual([]);
    expect(ids(core, "new")).toEqual(["a"]);
    expect(ids(core, "newtag")).toEqual(["a"]);
  });

  it("upsert with the same id twice in one batch keeps the last", () => {
    const core = createIndexCore();
    core.upsert([doc("a", "first"), doc("a", "second")]);
    expect(ids(core, "first")).toEqual([]);
    expect(ids(core, "second")).toEqual(["a"]);
  });

  it("remove drops documents and ignores unknown ids", () => {
    const core = createIndexCore();
    core.upsert([doc("a", "alpha task"), doc("b", "alpha other")]);
    core.remove(["a", "nope"]);
    expect(ids(core, "alpha")).toEqual(["b"]);
    core.remove(["b"]);
    expect(ids(core, "alpha")).toEqual([]);
  });

  it("a removed id can be added again", () => {
    const core = createIndexCore();
    core.upsert([doc("a", "alpha")]);
    core.remove(["a"]);
    core.upsert([doc("a", "beta")]);
    expect(ids(core, "alpha")).toEqual([]);
    expect(ids(core, "beta")).toEqual(["a"]);
  });

  it("caps hits at the limit and returns score and matched terms", () => {
    const core = createIndexCore();
    core.upsert(Array.from({ length: 30 }, (_, i) => doc(`t${i}`, `common word ${i}`)));
    const { open: hits, openTotal } = core.query("common", [], 5, 5);
    expect(hits).toHaveLength(5);
    expect(openTotal).toBe(30);
    expect(hits[0]!.score).toBeGreaterThan(0);
    expect(hits[0]!.terms).toEqual(["common"]);
  });

  it("an empty or blank query has no hits; an empty index too", () => {
    const core = createIndexCore();
    const none = { open: [], done: [], openTotal: 0, doneTotal: 0 };
    expect(core.query("x", [], 5, 5)).toEqual(none);
    core.upsert([doc("a", "alpha")]);
    expect(core.query("", [], 5, 5)).toEqual(none);
    expect(core.query("   ", [], 5, 5)).toEqual(none);
    const capped = core.query("alpha", [], 0, 0);
    expect(capped.open).toEqual([]);
    expect(capped.openTotal).toBe(1); // the totals count what matches, the caps only cut the hits
  });
});

const DAY = 86_400_000;
const q = (core: IndexCore, text: string, tags: string[][] = [], open = 20, done = 20) => core.query(text, tags, open, done);
const idsOf = (hits: readonly { id: string }[]) => hits.map((h) => h.id);

describe("index core: open and done", () => {
  it("splits hits by done, cuts each group at its own limit and counts the totals", () => {
    const core = createIndexCore();
    core.upsert([
      ...Array.from({ length: 7 }, (_, i) => doc(`o${i}`, `common ${i}`)),
      ...Array.from({ length: 5 }, (_, i) => doc(`d${i}`, `common ${i}`, "", [], { done: true, completedAt: (i + 1) * DAY })),
    ]);
    const r = q(core, "common", [], 3, 2);
    expect(r.open).toHaveLength(3);
    expect(r.done).toHaveLength(2);
    expect(r.openTotal).toBe(7);
    expect(r.doneTotal).toBe(5);
    expect(r.open.every((h) => h.id.startsWith("o"))).toBe(true);
    expect(r.done.every((h) => h.id.startsWith("d"))).toBe(true);
  });

  it("a hit carries its score, matched terms and inTitle", () => {
    const core = createIndexCore();
    core.upsert([doc("t", "rocket plan"), doc("d", "plan", "launch a rocket soon")]);
    const r = q(core, "rocket");
    const byId = new Map(r.open.map((h) => [h.id, h]));
    expect(byId.get("t")).toMatchObject({ inTitle: true, terms: ["rocket"] });
    expect(byId.get("t")!.score).toBeGreaterThan(0);
    expect(byId.get("t")!.snippet).toBeUndefined();
    expect(byId.get("d")).toMatchObject({ inTitle: false, terms: ["rocket"] });
  });
});

describe("index core: snippets", () => {
  it("a description-only hit has a snippet of at most 90 characters with ranges on the matched words", () => {
    const filler = Array.from({ length: 30 }, (_, i) => `filler${i}`).join(" ");
    const core = createIndexCore();
    core.upsert([doc("a", "Plan", `${filler} budget ${filler}`)]);
    const hit = q(core, "budget").open[0]!;
    expect(hit.inTitle).toBe(false);
    const s = hit.snippet!;
    expect(s.text.length).toBeLessThanOrEqual(90);
    expect(s.text.startsWith("…") && s.text.endsWith("…")).toBe(true);
    expect(s.ranges.map(([a, b]) => s.text.slice(a, b))).toEqual(["budget"]);
  });

  it("marks the word a fuzzy or prefix query matched", () => {
    const core = createIndexCore();
    core.upsert([doc("a", "Plan", "the quarterly budget review")]);
    for (const text of ["budg", "budjet"]) {
      const s = q(core, text).open[0]!.snippet!;
      expect(s.ranges.map(([a, b]) => s.text.slice(a, b))).toEqual(["budget"]);
    }
  });

  it("a title hit has no snippet, a tag-only match has none either", () => {
    const core = withTags("finance");
    core.upsert([doc("a", "budget", "budget again"), doc("b", "Zzz", "nothing", ["g-finance"])]);
    expect(q(core, "budget").open[0]!.snippet).toBeUndefined();
    const b = q(core, "finance").open[0]!;
    expect(b).toMatchObject({ id: "b", inTitle: false });
    expect(b.snippet).toBeUndefined();
  });

  it("snippets come from the plain description as indexed, whatever is cut", () => {
    const core = createIndexCore();
    core.upsert([doc("a", "Plan", "line one\nthe needle line")]);
    expect(q(core, "needle").open[0]!.snippet!.text).toBe("line one the needle line");
  });
});

describe("index core: tags", () => {
  it("a word matching a tag name finds the task", () => {
    const core = withTags("errands");
    core.upsert([doc("a", "x", "", ["g-errands"]), doc("b", "y")]);
    expect(ids(core, "errands")).toEqual(["a"]);
  });

  it("a tag never named is not searchable by its id", () => {
    const core = createIndexCore();
    core.upsert([doc("a", "x", "", ["g-ghost"])]);
    expect(ids(core, "ghost")).toEqual([]);
  });

  it("a rename re-indexes the documents carrying the tag", () => {
    const core = withTags("errands");
    core.upsert([doc("a", "x", "", ["g-errands"]), doc("b", "y")]);
    core.tags([{ id: "g-errands", name: "chores" }], []);
    expect(ids(core, "errands")).toEqual([]);
    expect(ids(core, "chores")).toEqual(["a"]);
  });

  it("a tag removed from the live set stops matching, restoring it matches again", () => {
    const core = withTags("errands");
    core.upsert([doc("a", "x", "", ["g-errands"])]);
    core.tags([], ["g-errands"]);
    expect(ids(core, "errands")).toEqual([]);
    core.tags([{ id: "g-errands", name: "errands" }], []);
    expect(ids(core, "errands")).toEqual(["a"]);
  });

  it("a tag message re-indexes documents that arrived before the tag", () => {
    const core = createIndexCore();
    core.upsert([doc("a", "x", "", ["g-late"])]);
    expect(ids(core, "late")).toEqual([]);
    core.tags([{ id: "g-late", name: "late" }], []);
    expect(ids(core, "late")).toEqual(["a"]);
  });

  it("links on and off re-index the document", () => {
    const core = withTags("urgent");
    core.upsert([doc("a", "x")]);
    core.links([{ taskId: "a", tagId: "g-urgent" }], []);
    expect(ids(core, "urgent")).toEqual(["a"]);
    core.links([], [{ taskId: "a", tagId: "g-urgent" }]);
    expect(ids(core, "urgent")).toEqual([]);
  });

  it("a links message for an unknown document applies when the document arrives", () => {
    const core = withTags("urgent");
    core.links([{ taskId: "late", tagId: "g-urgent" }], []);
    expect(ids(core, "urgent")).toEqual([]);
    core.upsert([doc("late", "x", "", [], { archived: true })]);
    expect(ids(core, "urgent")).toEqual(["late"]);
  });

  it("an archived upsert merges tag ids, a store upsert replaces them", () => {
    const core = withTags("one", "two", "three");
    core.upsert([doc("a", "x", "", ["g-one"], { archived: true })]);
    core.upsert([doc("a", "x", "", ["g-two"], { archived: true })]);
    expect(core.query("", [["g-one"]], 5, 5).open.map((h) => h.id)).toEqual(["a"]);
    expect(core.query("", [["g-two"]], 5, 5).open.map((h) => h.id)).toEqual(["a"]);
    expect(ids(core, "one")).toEqual(["a"]);
    // the store's upsert is authoritative
    core.upsert([doc("a", "x", "", ["g-three"])]);
    expect(ids(core, "one")).toEqual([]);
    expect(ids(core, "two")).toEqual([]);
    expect(ids(core, "three")).toEqual(["a"]);
    expect(core.query("", [["g-one"]], 5, 5).openTotal).toBe(0);
  });

  it("an archived upsert never overwrites a document the store already holds", () => {
    const core = withTags("one");
    core.upsert([doc("a", "live title", "", ["g-one"])]);
    core.upsert([doc("a", "stale title", "", [], { archived: true })]);
    expect(ids(core, "live")).toEqual(["a"]);
    expect(ids(core, "stale")).toEqual([]);
    core.dropArchived();
    expect(ids(core, "live")).toEqual(["a"]);
  });

  it("dropArchived removes the archived documents only", () => {
    const core = withTags("t");
    core.upsert([
      doc("live", "alpha", "", ["g-t"]),
      doc("old", "alpha", "", ["g-t"], { archived: true, done: true, completedAt: DAY }),
    ]);
    core.dropArchived();
    expect(ids(core, "alpha")).toEqual(["live"]);
    expect(q(core, "", [["g-t"]]).openTotal).toBe(1);
    expect(q(core, "", [["g-t"]]).doneTotal).toBe(0);
    // a document can be archived again afterwards
    core.upsert([doc("old", "alpha", "", [], { archived: true })]);
    expect(ids(core, "alpha").sort()).toEqual(["live", "old"]);
  });

  it("dropArchived also drops the links that wait for a document not indexed yet", () => {
    const core = withTags("garden");
    core.links([{ taskId: "x", tagId: "g-garden" }], []);
    core.dropArchived();
    core.upsert([doc("x", "plain", "", [], { archived: true })]);
    expect(q(core, "", [["g-garden"]]).openTotal).toBe(0);
    expect(ids(core, "garden")).toEqual([]);
  });

  it("a removed document leaves the tag sets", () => {
    const core = withTags("t");
    core.upsert([doc("a", "x", "", ["g-t"])]);
    core.remove(["a"]);
    expect(q(core, "", [["g-t"]]).openTotal).toBe(0);
    core.upsert([doc("a", "x", "", [], { archived: true })]); // an archived upsert merges: nothing old to merge with
    expect(q(core, "", [["g-t"]]).openTotal).toBe(0);
  });
});

describe("index core: tag filters", () => {
  const tagged = () => {
    const core = withTags("a", "b", "c");
    core.upsert([
      doc("1", "buy milk", "", ["g-a"]),
      doc("2", "buy bread", "", ["g-b"]),
      doc("3", "buy eggs", "", ["g-a", "g-b"]),
      doc("4", "sell car", "", ["g-c"]),
    ]);
    return core;
  };

  it("ANDs across groups and ORs within one", () => {
    const core = tagged();
    expect(idsOf(q(core, "", [["g-a"], ["g-b"]]).open)).toEqual(["3"]);
    expect(idsOf(q(core, "", [["g-a", "g-b"]]).open).sort()).toEqual(["1", "2", "3"]);
    expect(idsOf(q(core, "", [["g-a", "g-c"], ["g-b"]]).open)).toEqual(["3"]);
  });

  it("filters a text query the same way", () => {
    const core = tagged();
    expect(idsOf(q(core, "buy", [["g-a"]]).open).sort()).toEqual(["1", "3"]);
    expect(idsOf(q(core, "buy", [["g-a"], ["g-b"]]).open)).toEqual(["3"]);
    expect(q(core, "sell", [["g-a"]]).openTotal).toBe(0);
  });

  it("an empty group matches nothing", () => {
    const core = tagged();
    expect(q(core, "", [[]]).openTotal).toBe(0);
    expect(q(core, "buy", [[]]).openTotal).toBe(0);
  });

  it("tag-only: open by id descending, done by completion descending, with totals and caps", () => {
    const core = withTags("t");
    core.upsert([
      doc("0001", "x", "", ["g-t"]),
      doc("0003", "x", "", ["g-t"]),
      doc("0002", "x", "", ["g-t"]),
      doc("d1", "x", "", ["g-t"], { done: true, completedAt: 5 * DAY }),
      doc("d2", "x", "", ["g-t"], { done: true, completedAt: 9 * DAY }),
      doc("d3", "x", "", ["g-t"], { done: true, completedAt: 7 * DAY }),
      doc("none", "x"),
    ]);
    const r = q(core, "", [["g-t"]], 2, 2);
    expect(idsOf(r.open)).toEqual(["0003", "0002"]);
    expect(idsOf(r.done)).toEqual(["d2", "d3"]);
    expect(r.openTotal).toBe(3);
    expect(r.doneTotal).toBe(3);
    expect(r.open[0]).toMatchObject({ score: 0, terms: [], inTitle: false });
    expect(r.open[0]!.snippet).toBeUndefined();
  });

  it("tag-only ties in completion order fall back to id descending", () => {
    const core = withTags("t");
    core.upsert([
      doc("a", "x", "", ["g-t"], { done: true, completedAt: DAY }),
      doc("c", "x", "", ["g-t"], { done: true, completedAt: DAY }),
      doc("b", "x", "", ["g-t"], { done: true, completedAt: DAY }),
    ]);
    expect(idsOf(q(core, "", [["g-t"]]).done)).toEqual(["c", "b", "a"]);
  });

  it("tag-only skips tag links of documents that were never indexed", () => {
    const core = withTags("t");
    core.links([{ taskId: "ghost", tagId: "g-t" }], []);
    expect(q(core, "", [["g-t"]]).openTotal).toBe(0);
  });
});

describe("index core: text without terms", () => {
  it("text that tokenizes to nothing is empty: a tag query lists every carrier, no tags is empty", () => {
    const core = withTags("gar");
    core.upsert([doc("a", "x", "", ["g-gar"]), doc("b", "y")]);
    for (const text of ["-", " - ", "...", "\u0301"]) {
      expect(idsOf(q(core, text, [["g-gar"]]).open)).toEqual(["a"]);
      expect(q(core, text).openTotal).toBe(0);
    }
  });
});

describe("index core: long descriptions", () => {
  it("a hit deep in a long description gets a bounded snippet around the match", () => {
    const core = createIndexCore();
    const long = `${"filler ".repeat(500)}needle ${"filler ".repeat(500)}`;
    core.upsert([doc("a", "Plan", long)]);
    const s = q(core, "needle").open[0]!.snippet!;
    expect(s.text.length).toBeLessThanOrEqual(90);
    expect(s.ranges.map(([a, b]) => s.text.slice(a, b))).toEqual(["needle"]);
  });
});
