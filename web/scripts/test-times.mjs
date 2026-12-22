#!/usr/bin/env node
// Where the test time goes (docs/specs/2026-12-22-fast-tests-design.md §4.2). Every runner of scripts/check.sh writes
// its tests as rows `{suite, file, name, ms, ok}` into `<job>-<pid>.times.json` beside the job's log (Vitest and
// Playwright through the reporters below, `go test -json` through the filter); this prints the slowest of a run.
//
//   node web/scripts/test-times.mjs <dir> [n]        the n (20) slowest files and tests of the reports in <dir>
//   go test -json … | node web/scripts/test-times.mjs --go   go test's readable output; rows go to $TP_TIMES
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join, relative } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

/** @typedef {{ suite: string; file: string; name: string; ms: number; ok: boolean }} Row */

/** The name of a file's own cost before its first test (imports, setup): it counts for the file only. */
export const LOADING = "(loading)";

/** @param {Row[]} rows @param {number} n @returns {{ files: Row[]; tests: Row[] }} */
export function slowest(rows, n) {
  /** @type {Map<string, Row>} */
  const files = new Map();
  for (const r of rows) {
    const key = `${r.suite} ${r.file}`;
    const f = files.get(key) ?? { suite: r.suite, file: r.file, name: "", ms: 0, ok: true };
    f.ms += r.ms;
    f.ok &&= r.ok;
    files.set(key, f);
  }
  const top = (/** @type {Row[]} */ list) => list.sort((a, b) => b.ms - a.ms).slice(0, n);
  return { files: top([...files.values()]), tests: top(rows.filter((r) => r.name !== LOADING)) };
}

/** @param {{ files: Row[]; tests: Row[] }} top */
export function table({ files, tests }) {
  const line = (/** @type {Row} */ r) => `${(r.ms / 1000).toFixed(1).padStart(5)}s  ${r.suite.padEnd(8)} ${r.file}${r.name ? ` › ${r.name}` : ""}`;
  return ["slowest files (their tests and loading, summed):", ...files.map(line), "slowest tests:", ...tests.map(line)].join("\n");
}

/** Every report of a run's directory. @param {string} dir @returns {Row[]} */
export function readRows(dir) {
  return readdirSync(dir)
    .filter((f) => f.endsWith(".times.json"))
    .flatMap((f) => {
      try {
        return JSON.parse(readFileSync(join(dir, f), "utf8"));
      } catch (e) {
        throw new Error(`${join(dir, f)}: not a time report (${e instanceof Error ? e.message : e})`, { cause: e });
      }
    });
}

/** Writes a runner's rows where scripts/check.sh asked (`TP_TIMES`: the path without its ending), else nowhere. @param {Row[]} rows */
export function writeRows(rows) {
  if (process.env.TP_TIMES) writeFileSync(`${process.env.TP_TIMES}-${process.pid}.times.json`, JSON.stringify(rows));
}

const cwdPath = (/** @type {string} */ file) => relative(process.cwd(), file);

/** Vitest's reporter. */
export class VitestTimes {
  /** @param {ReadonlyArray<import("vitest/node").TestModule>} modules */
  onTestRunEnd(modules) {
    /** @type {Row[]} */
    const rows = [];
    for (const m of modules) {
      const project = m.project.name;
      const suite = project.includes("webkit") ? "webkit" : project.includes("browser") ? "browser" : "unit";
      const file = cwdPath(m.moduleId);
      const d = m.diagnostic();
      rows.push({ suite, file, name: LOADING, ms: d.environmentSetupDuration + d.prepareDuration + d.collectDuration + d.setupDuration, ok: m.ok() });
      for (const t of m.children.allTests()) rows.push({ suite, file, name: t.fullName, ms: t.diagnostic()?.duration ?? 0, ok: t.ok() });
    }
    writeRows(rows);
  }
}

/** Playwright's reporter. */
export default class PlaywrightTimes {
  /** @type {Row[]} */
  rows = [];
  /** @param {import("@playwright/test/reporter").TestCase} test @param {import("@playwright/test/reporter").TestResult} result */
  onTestEnd(test, result) {
    const webkit = test.parent.project()?.name.includes("webkit");
    this.rows.push({ suite: webkit ? "e2e-wk" : "e2e", file: cwdPath(test.location.file), name: test.title, ms: result.duration, ok: test.ok() });
  }
  onEnd() {
    writeRows(this.rows);
  }
  printsToStdio() {
    return false;
  }
}

/**
 * Turns `go test -json` back into what `go test` prints (package lines, failures, build errors) and collects its
 * top-level tests. A cached package's times are of an earlier run: no rows.
 * @param {(text: string) => void} print
 */
export function createGoFilter(print) {
  /** @type {Row[]} */
  const rows = [];
  /** Output of tests not known to have passed. @type {Map<string, Map<string, string>>} */
  const held = new Map();
  /** @type {Map<string, Row[]>} */
  const pending = new Map();
  const cached = new Set();
  return {
    /** @param {string} text */
    line(text) {
      if (!text.startsWith("{")) return print(`${text}\n`);
      const e = JSON.parse(text);
      if (e.Action === "build-output") return print(e.Output);
      const pkg = e.Package;
      if (e.Action === "output") {
        if (e.Test !== undefined) {
          const tests = held.get(pkg) ?? held.set(pkg, new Map()).get(pkg);
          tests?.set(e.Test, (tests.get(e.Test) ?? "") + e.Output);
        } else if (e.Output !== "PASS\n") {
          if (e.Output.includes("(cached)")) cached.add(pkg);
          print(e.Output);
        }
        return;
      }
      if (e.Action !== "pass" && e.Action !== "fail" && e.Action !== "skip") return;
      if (e.Test === undefined) {
        // A package failed: what its unfinished and failed tests said (a panic ends the package mid-test).
        if (e.Action === "fail") for (const out of held.get(pkg)?.values() ?? []) print(out);
        held.delete(pkg);
        if (!cached.has(pkg)) rows.push(...(pending.get(pkg) ?? []));
        pending.delete(pkg);
        return;
      }
      if (e.Action !== "fail") held.get(pkg)?.delete(e.Test);
      if (e.Action === "skip" || e.Test.includes("/")) return;
      const list = pending.get(pkg) ?? [];
      list.push({ suite: "go", file: pkg.replace(/^todopia\/server\//, ""), name: e.Test, ms: Math.round((e.Elapsed ?? 0) * 1000), ok: e.Action === "pass" });
      pending.set(pkg, list);
    },
    rows: () => rows,
  };
}

if (process.argv[1] && basename(process.argv[1]) === basename(fileURLToPath(import.meta.url))) {
  if (process.argv[2] === "--go") {
    const f = createGoFilter((s) => process.stdout.write(s));
    for await (const l of createInterface({ input: process.stdin })) f.line(l);
    writeRows(f.rows());
  } else {
    const rows = readRows(process.argv[2] ?? ".");
    if (rows.length > 0) console.log(table(slowest(rows, Number(process.argv[3] ?? 20))));
  }
}
