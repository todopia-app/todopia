import { jsWork } from "../../../test/js-work";
import { describe, expect, it } from "vitest";
import { createIndexCore, type IndexCore, type IndexDoc } from "./index-core";

// The search worker's code path: titles of 3-8 words, short descriptions, 0-3 tags, a fifth of the tasks done, generated
// the same every time. What MiniSearch does inside a query is a library's work: `make perf` times it.
const WORDS = (
  "buy call write plan review send book fix clean read pay order schedule prepare finish update " +
  "report meeting dentist groceries invoice budget presentation travel flight hotel birthday gift " +
  "project design deploy server database backup email phone doctor lunch dinner workout run " +
  "garden kitchen laundry taxes insurance passport visa tickets conference slides draft notes"
).split(" ");
const TAGS = ["work", "home", "urgent", "errands", "finance", "health", "travel", "ideas"];

function generate(n: number): IndexDoc[] {
  let seed = 42;
  const rnd = (k: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed % k;
  };
  const sentence = (words: number) => Array.from({ length: words }, () => WORDS[rnd(WORDS.length)]).join(" ");
  return Array.from({ length: n }, (_, i) => ({
    id: `t${i}`,
    title: sentence(3 + rnd(6)),
    description: sentence(rnd(12)),
    tagIds: Array.from({ length: rnd(4) }, () => `tag-${TAGS[rnd(TAGS.length)]!}`),
    done: rnd(5) === 0,
    completedAt: 1_700_000_000_000 + rnd(1_000_000) * 1000,
    archived: false,
  }));
}

function build(n: number): { core: IndexCore; docs: IndexDoc[] } {
  const core = createIndexCore();
  core.tags(TAGS.map((t) => ({ id: `tag-${t}`, name: t })), []);
  const docs = generate(n);
  for (let i = 0; i < docs.length; i += 500) core.upsert(docs.slice(i, i + 500));
  return { core, docs };
}

// the sidebar's caps (100 + 100), the heavier of the two callers
const OPEN = 100;
const DONE = 100;

describe("the index core's work", () => {
  it("a query reads what it finds, not the tasks around it", () => {
    const { core } = build(10_000);
    // a common and a rare prefix, whole words, a two-word AND, a typo, a tag's name
    const queries = ["b", "buy", "gro", "buy groc", "invoise", "urgent", "re"];
    const buy = core.query("buy", [], OPEN, DONE);
    expect(buy.open).toHaveLength(OPEN); // the corpus is dense enough to be a real test
    expect(buy.done.length).toBeGreaterThan(0);
    expect(core.query("invoise", [], OPEN, DONE).openTotal).toBeGreaterThan(0); // fuzzy
    for (const q of queries) {
      const { openTotal, doneTotal } = core.query(q, [], OPEN, DONE);
      expect.soft(jsWork(() => core.query(q, [], OPEN, DONE)) / (openTotal + doneTotal), `"${q}", a hit of ${openTotal + doneTotal}`).toBeLessThanOrEqual(5);
    }
  });

  it("a tag filter, with and without text, passes each task a few times at most", () => {
    const { core } = build(10_000);
    const groups: Array<{ text: string; tags: string[][] }> = [
      { text: "", tags: [["tag-work"]] },
      { text: "", tags: [["tag-work", "tag-home"]] },
      { text: "", tags: [["tag-work"], ["tag-urgent"]] },
      { text: "buy", tags: [["tag-work"]] },
      { text: "pre", tags: [["tag-home", "tag-travel"], ["tag-finance"]] },
    ];
    expect(core.query("", [["tag-work"]], OPEN, DONE).open).toHaveLength(OPEN);
    for (const g of groups) {
      const work = () => jsWork(() => core.query(g.text, g.tags, OPEN, DONE));
      // The least of three: a run in which V8 optimizes a loop of 10,000 rounds counts up to a fifth more (125,075 or 150,034).
      expect.soft(Math.min(work(), work(), work()), JSON.stringify(g)).toBeLessThanOrEqual(150_000);
    }
  });

  it("the snippet of a word late in a long description walks the description once", () => {
    // 150 tasks with "needle" after `lead` words, 120 of them done.
    const work = (lead: number) => {
      const { core } = build(500);
      const words = (n: number, from: number) => Array.from({ length: n }, (_, i) => WORDS[(i + from) % WORDS.length]).join(" ");
      core.upsert(
        Array.from({ length: 150 }, (_, i): IndexDoc => ({
          id: `long${i}`,
          title: "Zzz",
          description: `${words(lead, i)} needle ${words(60, i)}`,
          tagIds: [],
          done: i < 120,
          completedAt: 1_700_000_000_000 + i * 1000,
          archived: false,
        })),
      );
      const r = core.query("needle", [], OPEN, DONE);
      expect(r.done).toHaveLength(DONE);
      expect(r.done.every((h) => h.snippet && h.snippet.ranges.length > 0)).toBe(true);
      return jsWork(() => core.query("needle", [], OPEN, DONE));
    };
    const [short, long] = [work(40), work(400)];
    expect.soft(long).toBeLessThanOrEqual(260_000);
    expect.soft(long / short).toBeLessThan(10);
  });

  it("one changed task does not touch the others", () => {
    const change = (n: number) => {
      const { core, docs } = build(n);
      core.upsert([{ ...docs[7]!, title: `${docs[7]!.title} once` }]);
      return jsWork(() => core.upsert([{ ...docs[7]!, title: `${docs[7]!.title} changed` }]));
    };
    const among1000 = change(1000);
    expect.soft(among1000).toBeLessThanOrEqual(40);
    expect.soft(change(5000)).toBeLessThanOrEqual(40);
  });
});
