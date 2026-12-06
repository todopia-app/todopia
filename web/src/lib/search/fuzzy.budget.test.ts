import { describe, expect, it } from "vitest";
import { matchQuery, prepareRows, type Matchable } from "./fuzzy";

// Budget of spec M4a §5.3 / §11.2: one keystroke over every command row (about 150 with variants)
// and 500 lists <= 2 ms p95. Rows are the palette's snapshot: built and prepared
// (`prepareRows`) once per open, matched per keystroke.
// Real timers; numbers are printed so they can be reported.

const VERBS = ["Go to", "Show", "Hide", "Set", "Toggle", "Open", "Move", "Delete", "Complete", "Group by"];
const NOUNS = ["day view", "week view", "task", "list", "tag", "priority", "backlog", "trash", "sidebar", "calendar"];
const ARGS = ["Monday", "Sunday", "High", "Medium", "Low", "today", "tomorrow", "next week", "3 days", "none"];

function commandRows(): Matchable[] {
  const rows: Matchable[] = [];
  for (let i = 0; i < 150; i++) {
    const text = `${VERBS[i % 10]} ${NOUNS[Math.floor(i / 10) % 10]}${i % 3 === 0 ? `: ${ARGS[i % 10]}` : ""}`;
    rows.push({ text, keywords: [NOUNS[(i * 7) % 10]!, ARGS[(i * 3) % 10]!, "preferences"] });
  }
  return rows;
}

function listRows(): Matchable[] {
  return Array.from({ length: 500 }, (_, i) => ({
    text: `${["Project", "Home", "Work", "Reading", "Travel"][i % 5]} ${["alpha", "beta", "gamma", "delta"][i % 4]} ${i}`,
  }));
}

const p95 = (xs: number[]) => xs.sort((a, b) => a - b)[Math.floor(xs.length * 0.95)]!;
const QUERIES = ["g", "gr", "grp", "grp t", "week mon", "prio hi", "3 da", "inb", "set", "zzz", "tg", "se vi"];

describe("matcher budget", () => {
  it("prepareRows over ~150 command rows and 500 lists <= 4 ms p95 (once per palette open)", () => {
    const times: number[] = [];
    for (let run = 0; run < 60; run++) {
      const rows = [...commandRows(), ...listRows()]; // fresh objects, as the palette builds per open
      const t0 = performance.now();
      prepareRows(rows);
      if (run >= 10) times.push(performance.now() - t0); // the first runs are JIT-cold
    }
    const result = p95(times);
    console.log(`[budget] prepareRows: 650 rows, p95 ${result.toFixed(3)} ms`);
    expect(result).toBeLessThanOrEqual(4);
  });

  it("every keystroke, the first after prepareRows included, over the same rows <= 2 ms p95", () => {
    const first: number[] = [];
    const later: number[] = [];
    for (let run = 0; run < 60; run++) {
      const rows = [...commandRows(), ...listRows()]; // a new open: new row objects
      prepareRows(rows);
      // the first keystroke of this open (a different query each run), then every query as a later one
      const keystrokes = [QUERIES[run % QUERIES.length]!, ...QUERIES];
      keystrokes.forEach((q, k) => {
        const t0 = performance.now();
        let hits = 0;
        for (const r of rows) if (matchQuery(q, r)) hits++;
        const dt = performance.now() - t0;
        expect(hits).toBeGreaterThanOrEqual(0);
        if (run < 10) return; // JIT warm-up
        (k === 0 ? first : later).push(dt);
      });
    }
    const all = [...first, ...later];
    console.log(
      `[budget] matcher: 650 rows, first keystroke after prepareRows p95 ${p95([...first]).toFixed(3)} ms, ` +
        `later p95 ${p95([...later]).toFixed(3)} ms, all (${all.length}) p95 ${p95([...all]).toFixed(3)} ms`,
    );
    expect(p95([...first])).toBeLessThanOrEqual(2);
    expect(p95([...later])).toBeLessThanOrEqual(2);
  });
});
