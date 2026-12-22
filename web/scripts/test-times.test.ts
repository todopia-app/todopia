import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createGoFilter, LOADING, readRows, slowest, table } from "./test-times.mjs";

const row = (suite: string, file: string, name: string, ms: number, ok = true) => ({ suite, file, name, ms, ok });

describe("slowest", () => {
  const rows = [row("unit", "a.test.ts", "one", 30), row("unit", "a.test.ts", "two", 40), row("e2e", "b.spec.ts", "long", 60), row("webkit", "a.test.ts", "one", 5)];

  it("ranks files by the sum of their tests, each suite apart, and tests by their own time", () => {
    const { files, tests } = slowest(rows, 2);
    expect(files.map((f) => [f.suite, f.file, f.ms])).toEqual([["unit", "a.test.ts", 70], ["e2e", "b.spec.ts", 60]]);
    expect(tests.map((t) => t.name)).toEqual(["long", "two"]);
  });

  it("a file's loading counts for the file, not as a test", () => {
    const { files, tests } = slowest([row("unit", "a", LOADING, 500), row("unit", "a", "one", 1)], 5);
    expect(files[0]!.ms).toBe(501);
    expect(tests.map((t) => t.name)).toEqual(["one"]);
  });

  it("prints seconds, the suite and the place", () => {
    expect(table(slowest([row("e2e", "b.spec.ts", "long", 1234)], 5))).toContain("  1.2s  e2e      b.spec.ts › long");
  });
});

describe("readRows", () => {
  const dir = mkdtempSync(join(tmpdir(), "tp-times-"));

  it("joins every report of a run", () => {
    writeFileSync(join(dir, "x.times.json"), JSON.stringify([row("unit", "a", "one", 1)]));
    writeFileSync(join(dir, "y.times.json"), JSON.stringify([row("go", "b", "two", 2)]));
    writeFileSync(join(dir, "y.log"), "not a report");
    expect(readRows(dir)).toHaveLength(2);
  });

  it("names the report it cannot read (a run killed while writing it)", () => {
    writeFileSync(join(dir, "z.times.json"), '[{"suite":"unit"');
    expect(() => readRows(dir)).toThrow(/z\.times\.json/);
  });
});

describe("the go test -json filter", () => {
  const ev = (e: object) => JSON.stringify(e);
  const run = (lines: string[]) => {
    const out: string[] = [];
    const f = createGoFilter((s: string) => out.push(s));
    lines.forEach((l) => f.line(l));
    return { out: out.join(""), rows: f.rows() };
  };
  const P = "todopia/server/internal/sync/apply";

  it("keeps the package lines, hides passing tests' output, and collects top-level tests", () => {
    const { out, rows } = run([
      ev({ Action: "run", Package: P, Test: "TestA" }),
      ev({ Action: "output", Package: P, Test: "TestA", Output: "chatter\n" }),
      ev({ Action: "pass", Package: P, Test: "TestA/case", Elapsed: 0.4 }),
      ev({ Action: "pass", Package: P, Test: "TestA", Elapsed: 0.5 }),
      ev({ Action: "output", Package: P, Output: "PASS\n" }),
      ev({ Action: "output", Package: P, Output: `ok  \t${P}\t0.7s\n` }),
      ev({ Action: "pass", Package: P, Elapsed: 0.7 }),
    ]);
    expect(out).toBe(`ok  \t${P}\t0.7s\n`);
    expect(rows).toEqual([row("go", "internal/sync/apply", "TestA", 500)]);
  });

  it("prints a failed test's output, a panic's, a build error and a line that is no JSON", () => {
    const { out, rows } = run([
      ev({ Action: "output", Package: P, Test: "TestB", Output: "    b_test.go:9: want 1\n" }),
      ev({ Action: "fail", Package: P, Test: "TestB", Elapsed: 0.1 }),
      ev({ Action: "output", Package: P, Test: "TestC", Output: "panic: boom\n" }),
      ev({ Action: "output", Package: P, Output: `FAIL\t${P}\t0.2s\n` }),
      ev({ Action: "fail", Package: P, Elapsed: 0.2 }),
      ev({ Action: "build-output", ImportPath: P, Output: "x.go:1: undefined: y\n" }),
      "go: downloading something",
    ]);
    for (const part of ["want 1", "panic: boom", "FAIL\t", "undefined: y", "go: downloading something"]) expect(out).toContain(part);
    expect(rows).toEqual([row("go", "internal/sync/apply", "TestB", 100, false)]);
  });

  it("a cached package adds no rows: its times are of another run", () => {
    const { rows } = run([
      ev({ Action: "pass", Package: P, Test: "TestA", Elapsed: 9 }),
      ev({ Action: "output", Package: P, Output: `ok  \t${P}\t(cached)\n` }),
      ev({ Action: "pass", Package: P, Elapsed: 0 }),
    ]);
    expect(rows).toEqual([]);
  });
});
