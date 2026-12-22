import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// A length in container units (`cqh`, `cqw`, …) is resolved by the style step: each frame that changes the container's
// size restyles everything inside it. A calendar card laid out with `cqh` made a zoom of a full week restyle 550 cards a
// frame, 23 ms of its 41 (web speed spec §1); the browser counts none of it among the restyled elements, so the counts of
// work (ADR 0091) cannot see it. A percent does the same in layout. `@container` queries are fine: they restyle on a
// threshold only.

const SRC = join(import.meta.dirname, "../..");
const sheets = readdirSync(SRC, { recursive: true, encoding: "utf8" }).filter((f) => /\.(svelte|css)$/.test(f));

describe("container units", () => {
  it("no style uses them", () => {
    expect(sheets.length).toBeGreaterThan(100);
    const used = sheets.flatMap((f) =>
      readFileSync(join(SRC, f), "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .split("\n")
        .flatMap((line) => (/\d(cqw|cqh|cqi|cqb|cqmin|cqmax)\b/.test(line) ? [`${f}: ${line.trim()}`] : [])),
    );
    expect(used).toEqual([]);
  });
});
