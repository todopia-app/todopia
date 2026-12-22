import { readFileSync } from "node:fs";
import { matchesGlob } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { codeFiles } from "./affected/graph.mjs";
import { COVERED } from "./imports-covered.mjs";

// The other runs leave out exactly what the coverage run names: one file fewer there would run nowhere.
it("what the ordinary runs leave out is what `pnpm test:coverage` runs", () => {
  const web = fileURLToPath(new URL("..", import.meta.url));
  const { scripts } = JSON.parse(readFileSync(`${web}/package.json`, "utf8")) as { scripts: Record<string, string> };
  const tests = codeFiles(web).filter((f) => /^src\/.*\.test\.ts$/.test(f) && !f.includes("budget"));
  const ran = scripts["test:coverage"]!.split("&&").flatMap((run) => {
    const browser = run.includes("--project browser");
    const names = run.trim().split(/\s+/).slice(2).filter((w, i, all) => w.startsWith("src/") && all[i - 1] !== "--project");
    return tests.filter((f) => f.endsWith(".browser.test.ts") === browser && names.some((n) => f.includes(n)));
  });
  expect(ran.length).toBeGreaterThan(3);
  expect(tests.filter((f) => COVERED.some((g) => matchesGlob(f, g))).sort()).toEqual(ran.sort());
});
