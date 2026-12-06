import { describe, expect, it } from "vitest";
import { createIndexCore, type IndexCore, type IndexDoc } from "./index-core";

// Budget of spec M4a §7.4 / M4b §6.2: a text query and a tag-only query on 10 000 tasks (titles of
// 3-8 words, short descriptions, 0-3 tags, a fifth of them done) < 10 ms p95 in the worker's code
// path, each answering open and done hits with totals and snippets. Generated deterministically;
// real timers; numbers are printed so they can be reported.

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

function readings(run: (q: string) => ReturnType<IndexCore["query"]>, queries: string[], rounds: number) {
  for (const q of queries) run(q); // warm up
  const times: number[] = [];
  for (let r = 0; r < rounds; r++) {
    for (const q of queries) {
      const t = performance.now();
      run(q);
      times.push(performance.now() - t);
    }
  }
  return times;
}

const p95 = (xs: number[]) => xs.sort((a, b) => a - b)[Math.floor(xs.length * 0.95)]!;

describe("index core budget", () => {
  it("a text query on 10 000 tasks < 10 ms p95", () => {
    const t0 = performance.now();
    const { core } = build(10_000);
    console.log(`[budget] index core: built 10000 docs in ${(performance.now() - t0).toFixed(0)} ms`);

    // prefixes, whole words, two-word ANDs, fuzzy typos, a tag, a very common prefix
    const queries = [
      "b", "bu", "buy", "gro", "groceries", "buy groc", "dentist call", "pres", "presenta", "invoise",
      "meting", "urgent", "work", "re", "pla", "flight hotel", "bkup", "tax", "send em", "cal den",
    ];
    const run = (q: string) => core.query(q, [], OPEN, DONE);
    const buy = run("buy");
    expect(buy.open).toHaveLength(OPEN); // the corpus is dense enough to be a real test
    expect(buy.done.length).toBeGreaterThan(0);
    expect(buy.openTotal + buy.doneTotal).toBeGreaterThan(OPEN);
    expect(run("invoise").openTotal).toBeGreaterThan(0); // fuzzy
    const times = readings(run, queries, 15);
    const worst = Math.max(...times);
    const result = p95(times);
    console.log(`[budget] index core: ${times.length} text queries, p95 ${result.toFixed(2)} ms, max ${worst.toFixed(2)} ms`);
    expect(result).toBeLessThan(10);
  });

  it("a tag filter, with and without text, on 10 000 tasks < 10 ms p95", () => {
    const { core } = build(10_000);
    const groups: Array<{ text: string; tags: string[][] }> = [
      { text: "", tags: [["tag-work"]] },
      { text: "", tags: [["tag-work", "tag-home"]] },
      { text: "", tags: [["tag-work"], ["tag-urgent"]] },
      { text: "", tags: [["tag-ideas"]] },
      { text: "buy", tags: [["tag-work"]] },
      { text: "pre", tags: [["tag-home", "tag-travel"], ["tag-finance"]] },
      { text: "meting", tags: [["tag-errands"]] },
    ];
    const run = (i: string) => {
      const g = groups[Number(i)]!;
      return core.query(g.text, g.tags, OPEN, DONE);
    };
    const tagOnly = run("0");
    expect(tagOnly.open).toHaveLength(OPEN);
    expect(tagOnly.done.length).toBeGreaterThan(0);
    const times = readings(run, groups.map((_, i) => String(i)), 30);
    const worst = Math.max(...times);
    const result = p95(times);
    console.log(`[budget] index core: ${times.length} tag queries, p95 ${result.toFixed(2)} ms, max ${worst.toFixed(2)} ms`);
    expect(result).toBeLessThan(10);
  });

  it("snippets of ~100 description-only hits in 3.6 KB descriptions, on 10 000 tasks < 10 ms p95", () => {
    const { core } = build(10_000);
    let seed = 7;
    const rnd = (k: number) => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed % k;
    };
    const words = (n: number) => Array.from({ length: n }, () => WORDS[rnd(WORDS.length)]).join(" ");
    // 150 tasks whose ~3.6 KB description (about 500 words) holds the rare word "needle" somewhere
    // late in the text, the worst place for a scan from the start; 120 of them done
    const long: IndexDoc[] = Array.from({ length: 150 }, (_, i) => ({
      id: `long${i}`,
      title: "Zzz",
      description: `${words(380 + rnd(60))} needle ${words(40 + rnd(60))}`,
      tagIds: [],
      done: i < 120,
      completedAt: 1_700_000_000_000 + i * 1000,
      archived: false,
    }));
    expect(long[0]!.description.length).toBeGreaterThan(3000);
    core.upsert(long);
    const run = () => core.query("needle", [], OPEN, DONE);
    const r = run();
    expect(r.done).toHaveLength(DONE);
    expect(r.open.length + r.done.length).toBeGreaterThanOrEqual(120);
    expect(r.done.every((h) => h.snippet && h.snippet.ranges.length > 0)).toBe(true);
    const times = readings(run, ["needle"], 60);
    const result = p95(times);
    console.log(`[budget] index core: ${times.length} snippet queries (3.6 KB descriptions), p95 ${result.toFixed(2)} ms, max ${Math.max(...times).toFixed(2)} ms`);
    expect(result).toBeLessThan(10);
  });

  it("prints the readings at 50 000 documents (not a budget)", () => {
    const t0 = performance.now();
    const { core } = build(50_000);
    console.log(`[budget] index core: built 50000 docs in ${(performance.now() - t0).toFixed(0)} ms`);
    const text = readings((q) => core.query(q, [], OPEN, DONE), ["buy", "groc", "dentist call", "invoise", "re"], 5);
    const tags = readings(() => core.query("", [["tag-work"]], OPEN, DONE), ["work"], 20);
    console.log(
      `[budget] index core at 50000: text p95 ${p95(text).toFixed(2)} ms, tag-only p95 ${p95(tags).toFixed(2)} ms`,
    );
  });

  it("an upsert of one task into 10 000 is fast (the change feed)", () => {
    const { core, docs } = build(10_000);
    const times: number[] = [];
    for (let i = 0; i < 200; i++) {
      const d = docs[(i * 37) % docs.length]!;
      const t = performance.now();
      core.upsert([{ ...d, title: `${d.title} changed` }]);
      times.push(performance.now() - t);
    }
    const result = p95(times);
    console.log(`[budget] index core: single upsert p95 ${result.toFixed(3)} ms`);
    expect(result).toBeLessThan(10);
  });
});
