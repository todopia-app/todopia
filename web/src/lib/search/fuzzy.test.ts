import { describe, expect, it } from "vitest";
import { matchQuery, type Matchable } from "./fuzzy";

const row = (text: string, ...keywords: string[]): Matchable => ({ text, keywords });
const score = (q: string, r: Matchable) => matchQuery(q, r)?.score ?? -Infinity;
const marked = (q: string, r: Matchable) => {
  const m = matchQuery(q, r);
  return m && m.ranges.map(([a, b]) => r.text.slice(a, b));
};

describe("matchQuery — spec §5.3 cases", () => {
  it.each([
    ["3 da", "3 days view"],
    ["week mon", "Week starts on Monday"],
    ["prio hi", "Priority: High"],
    ["grp tag", "Group by tag"],
    ["inb", "Inbox"],
  ])("%j finds %j", (q, text) => {
    expect(matchQuery(q, row(text))).not.toBeNull();
  });

  it("matches words in any order", () => {
    expect(matchQuery("mon week", row("Week starts on Monday"))).not.toBeNull();
  });

  it("returns null when any word does not match", () => {
    expect(matchQuery("week xyz", row("Week starts on Monday"))).toBeNull();
    expect(matchQuery("zz", row("Inbox"))).toBeNull();
  });

  it("an empty query matches everything with score 0 and no ranges", () => {
    expect(matchQuery("", row("Inbox"))).toEqual({ score: 0, ranges: [] });
    expect(matchQuery("   ", row("Inbox"))).toEqual({ score: 0, ranges: [] });
  });
});

describe("matchQuery — normalization", () => {
  it("ignores case, accents, ё and й", () => {
    expect(matchQuery("ELKA", row("Ёлка"))).toBeNull(); // latin does not match cyrillic
    expect(matchQuery("елка", row("Ёлка"))).not.toBeNull();
    expect(matchQuery("иод", row("Йод"))).not.toBeNull();
    expect(matchQuery("cafe", row("Café"))).not.toBeNull();
    expect(matchQuery("café", row("CAFE"))).not.toBeNull();
  });
});

describe("matchQuery — ordering", () => {
  it("an exact prefix of a title word beats a word-start subsequence", () => {
    expect(score("gro", row("Group by tag"))).toBeGreaterThan(score("grp", row("Group by tag")));
  });

  it("a word-start subsequence beats an inner subsequence", () => {
    // both match "ab": "a big" at word starts, "cabin" inside a word
    expect(score("ab", row("a big"))).toBeGreaterThan(score("ab", row("cabin")));
    expect(score("gp", row("Group by tag"))).toBeGreaterThan(score("rp", row("Group by tag")));
  });

  it("an exact prefix beats an inner contiguous match", () => {
    expect(score("tag", row("Tag list"))).toBeGreaterThan(score("tag", row("Stage")));
  });

  it("a contiguous run scores higher than a scattered one", () => {
    expect(score("bcd", row("xabcdefg"))).toBeGreaterThan(score("bdf", row("xabcdefg")));
  });

  it("a title match beats a keyword-only match", () => {
    const title = row("Delete task");
    const keyword = row("Remove", "delete");
    expect(score("delete", title)).toBeGreaterThan(score("delete", keyword));
    // even a weak title match beats the best keyword match
    expect(score("dt", row("Delete task"))).toBeGreaterThan(score("delete", keyword));
  });

  it("a keyword finds a row whose title does not match", () => {
    expect(matchQuery("trash", row("Delete task", "trash", "remove"))).not.toBeNull();
  });

  it("a keyword match has no ranges (they index the title)", () => {
    expect(matchQuery("trash", row("Delete task", "trash"))!.ranges).toEqual([]);
  });

  it("an earlier title word beats a later one", () => {
    expect(score("ta", row("Task list"))).toBeGreaterThan(score("ta", row("List task")));
  });
});

describe("matchQuery — ranges", () => {
  it("marks a prefix", () => {
    expect(matchQuery("inb", row("Inbox"))!.ranges).toEqual([[0, 3]]);
  });

  it("marks each word separately", () => {
    expect(marked("prio hi", row("Priority: High"))).toEqual(["Prio", "Hi"]);
  });

  it("marks a scattered subsequence run by run", () => {
    expect(marked("grp", row("Group by tag"))).toEqual(["Gr", "p"]);
  });

  it("merges overlapping and touching ranges", () => {
    expect(matchQuery("gr gro", row("Group"))!.ranges).toEqual([[0, 3]]);
  });

  it("indexes the ORIGINAL text through accents", () => {
    const text = "Crème brûlée";
    expect(marked("brul", row(text))).toEqual(["brûl"]);
  });

  it("covers a decomposed mark with its base letter", () => {
    const text = "éx"; // é (decomposed) + x
    expect(matchQuery("ex", row(text))!.ranges).toEqual([[0, 3]]);
  });

  it("keeps indices right after astral characters", () => {
    const text = "😀 Inbox"; // the emoji is two UTF-16 units
    expect(marked("inb", row(text))).toEqual(["Inb"]);
    expect(matchQuery("inb", row(text))!.ranges).toEqual([[3, 6]]);
  });

  it("ranges are sorted and non-overlapping", () => {
    const m = matchQuery("tag grp", row("Group by tag"))!;
    for (let i = 1; i < m.ranges.length; i++) {
      expect(m.ranges[i]![0]).toBeGreaterThan(m.ranges[i - 1]![1] - 1);
    }
  });
});
