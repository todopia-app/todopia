import { jsWork } from "../../../test/js-work";
import { describe, expect, it } from "vitest";
import { matchQuery, prepareRows, type Matchable } from "./fuzzy";

// The palette's snapshot: every command row (about 150 with variants) and 500 lists, prepared once per open
// (`prepareRows`) and matched per keystroke.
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

const QUERIES = ["g", "gr", "grp", "grp t", "week mon", "prio hi", "3 da", "inb", "set", "zzz", "tg", "se vi"];

describe("the matcher's work", () => {
  it("preparing 650 rows is done once per open", () => {
    const rows = [...commandRows(), ...listRows()];
    expect.soft(jsWork(() => prepareRows(rows))).toBeLessThanOrEqual(120_000);
    expect.soft(jsWork(() => prepareRows(rows)), "again").toBeLessThanOrEqual(1_500);
  });

  it("a keystroke is a few steps a row, the first one of an open too", () => {
    const rows = [...commandRows(), ...listRows()];
    prepareRows(rows);
    const type = (q: string) => jsWork(() => rows.forEach((r) => matchQuery(q, r)));
    const first = type("g");
    expect.soft(first / type("g"), "the first keystroke prepares nothing").toBeLessThan(1.2);
    expect.soft(Math.max(...QUERIES.map(type)), "the worst query").toBeLessThanOrEqual(130_000);
  });
});
