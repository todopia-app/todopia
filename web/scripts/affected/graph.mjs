// The import graph of `web/`, read from the text of its files (docs/specs/2026-12-22-fast-tests-design.md §4.3):
// Vitest's `--changed` lists nothing for the browser projects, and a regular expression over ~1,200 files takes 0.1 s.
import { readdirSync, readFileSync } from "node:fs";
import { join, posix } from "node:path";

const ROOTS = ["src", "test", "scripts", "e2e", "e2e-auth", "perf"];
const CODE = /\.(ts|svelte|mjs|js|css|html)$/;
/** `import … from "./x"`, `export … from`, `import "./x"`, `import("./x")`, `new URL("./x", …)`, `vi.mock("./x")` and its kin, `@import "./x"`. */
const SPECIFIER = /(?:\bfrom\s*|\bimport\s*\(?\s*|\bnew URL\(\s*|\bvi\.\w+(?:<[^(]*>)?\(\s*(?:import\(\s*)?)["'`](\.{1,2}(?:\/[^"'`?]*)?)[?"'`]/g;

/** Every code file under the roots, relative to `webDir`. @param {string} webDir @returns {string[]} */
export function codeFiles(webDir) {
  /** @type {string[]} */
  const out = [];
  const walk = (/** @type {string} */ dir) => {
    let entries;
    try {
      entries = readdirSync(join(webDir, dir), { withFileTypes: true });
    } catch (e) {
      if (/** @type {NodeJS.ErrnoException} */ (e).code === "ENOENT") return; // a tree without this root (the tests')
      throw e;
    }
    for (const e of entries) {
      const path = `${dir}/${e.name}`;
      if (e.isDirectory()) {
        if (e.name !== "node_modules" && !e.name.startsWith(".")) walk(path);
      } else if (CODE.test(e.name)) out.push(path);
    }
  };
  ROOTS.forEach(walk);
  return out;
}

/** What a relative specifier may name. @param {string} base */
const candidates = (base) => [base, `${base}.ts`, `${base}.svelte.ts`, `${base}/index.ts`, base.replace(/\.js$/, ".ts"), `${base}.mjs`];

/**
 * Each file with the files that import it. An import of a file that is gone is kept under every name it may have had:
 * a deleted file still reaches those who import it.
 * @param {string} webDir @returns {Map<string, Set<string>>}
 */
export function buildGraph(webDir) {
  const files = codeFiles(webDir);
  const known = new Set(files);
  /** @type {Map<string, Set<string>>} */
  const importers = new Map();
  for (const file of files) {
    for (const [, spec] of readFileSync(join(webDir, file), "utf8").matchAll(SPECIFIER)) {
      const names = candidates(posix.join(posix.dirname(file), /** @type {string} */ (spec)));
      const target = names.find((n) => known.has(n));
      for (const name of target ? [target] : names) {
        const set = importers.get(name) ?? new Set();
        importers.set(name, set.add(file));
      }
    }
  }
  return importers;
}

/** Every file that imports a changed one, directly or not, with the least number of steps. @param {Map<string, Set<string>>} graph @param {string[]} changed @returns {Map<string, number>} */
export function reach(graph, changed) {
  const steps = new Map(changed.map((f) => [f, 0]));
  // A Map iterates over the keys added while iterating: this is the breadth-first queue.
  for (const [file, n] of steps) for (const by of graph.get(file) ?? []) if (!steps.has(by)) steps.set(by, n + 1);
  return steps;
}
