import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { E2E_MAP } from "./e2e-map.mjs";
import { changedFiles, scenarios, select } from "./select.mjs";

const web = fileURLToPath(new URL("../..", import.meta.url));
const many = <T>(n: number, f: (i: number) => T): T[] => Array.from({ length: n }, (_, i) => f(i));

// src/lib/features/goals/G.svelte is imported by one unit test and, through a chain, by 40 component tests.
const graph = new Map<string, Set<string>>([
  ["src/lib/features/goals/G.svelte", new Set(["src/g.test.ts", "src/x0.browser.test.ts", "src/hop.ts"])],
  ["src/hop.ts", new Set(many(39, (i) => `src/x${i + 1}.browser.test.ts`))],
]);
const files = [...graph.keys(), ...[...graph.values()].flatMap((s) => [...s])];
const spec = (file: string, n: number, smoke = 0) => many(n, (i) => ({ file, line: i + 1, title: `${file} ${i}`, smoke: i < smoke }));
const input = {
  base: "origin/main",
  graph,
  files,
  goPackages: [
    { path: "todopia/server/internal/planner/task", deps: [] },
    { path: "todopia/server/internal/sync/engine", deps: ["todopia/server/internal/planner/task"] },
    { path: "todopia/server/internal/platform/db", deps: [] },
  ],
  e2eMap: { "web/src/lib/features/goals": ["e2e-auth/goals.spec.ts"], "server/internal/planner": ["e2e-auth/planner.spec.ts"] },
  specs: [...spec("e2e-auth/planner.spec.ts", 6, 4), ...spec("e2e-auth/goals.spec.ts", 30)],
  caps: { browser: 25, e2e: 25 },
};
const of = (...changed: string[]) => select({ ...input, changed });

describe("select", () => {
  it("web code: its static checks, the unit tests that reach it, the nearest component tests, smoke and mapped scenarios", () => {
    const s = of("web/src/lib/features/goals/G.svelte");
    expect(s.jobs).toEqual(expect.arrayContaining(["web-check", "web-lint", "web-unit", "web-browser", "go-bins", "web-build", "e2e"]));
    expect(s.jobs).not.toContain("go-test");
    expect(s.unit).toEqual(["src/g.test.ts"]);
    expect(s.browser).toHaveLength(25);
    expect(s.browser[0]).toBe("src/x0.browser.test.ts");
    expect(s.leftOut.browser).toHaveLength(15);
    expect(s.e2e).toHaveLength(25);
    expect(s.e2e.slice(0, 5)).toEqual([...many(4, (i) => `e2e-auth/planner.spec.ts:${i + 1}`), "e2e-auth/goals.spec.ts:1"]);
    expect(s.leftOut.e2e).toHaveLength(9);
  });

  it("Go code: the packages that depend on it, and the smoke set over the real server", () => {
    const s = of("server/internal/planner/task/task.go");
    expect(s.go).toEqual(["todopia/server/internal/planner/task", "todopia/server/internal/sync/engine"]);
    expect(s.jobs).toEqual(expect.arrayContaining(["go-lint", "go-test", "go-bins", "web-build", "e2e"]));
    expect(s.jobs).not.toContain("web-unit");
    // A file beside the code (a corpus, an embedded template) is its package's.
    expect(of("server/internal/platform/db/testdata/x.json").go).toEqual(["todopia/server/internal/platform/db"]);
    expect(of("server/go.mod").go).toEqual(["./..."]);
  });

  it("a changed test runs whatever the caps say, and alone needs no scenario", () => {
    const s = of(...many(30, (i) => `web/src/x${i}.browser.test.ts`));
    expect(s.browser).toHaveLength(30);
    expect(s.jobs).not.toContain("e2e");
    const e = of("web/e2e-auth/goals.spec.ts"); // a new spec: no lines to compare
    expect(e.e2e).toHaveLength(30);
    expect(e.leftOut.e2e).toEqual([]);
  });

  it("in a changed spec the scenarios edited come first and always; what they share brings the rest, up to the cap", () => {
    const edited = (...at: [number, number][]) => select({ ...input, changed: ["web/e2e-auth/goals.spec.ts"], lines: new Map([["web/e2e-auth/goals.spec.ts", at]]) });
    expect(edited([7, 7]).e2e).toEqual(["e2e-auth/goals.spec.ts:7"]);
    expect(edited([0, 0], [7, 7]).e2e.slice(0, 2)).toEqual(["e2e-auth/goals.spec.ts:7", "e2e-auth/goals.spec.ts:1"]);
    expect(edited([0, 0]).e2e).toHaveLength(25);
  });

  it("the wire format touches both sides", () => {
    expect(of("proto/todopia/v1/sync.proto").jobs).toEqual(expect.arrayContaining(["gen", "repo", "go-test", "web-unit", "web-sync"]));
  });

  it("a file it cannot place runs every unit test and the smoke set, and it says so", () => {
    const s = of("web/vite.config.ts");
    expect(s.unit).toEqual(["src/g.test.ts"]);
    expect(s.e2e).toHaveLength(4);
    expect(s.notes.join("\n")).toMatch(/web\/vite\.config\.ts.*smoke/);
  });

  it("a setup file that no import names runs every unit test, some component tests and the smoke set, and it says so", () => {
    for (const f of ["test/setup-temporal.ts", "e2e-auth/global-setup.ts", "e2e/fixtures/x.json"]) {
      const s = select({ ...input, files: [...files, f], changed: [`web/${f}`] });
      expect(s.unit, f).toEqual(["src/g.test.ts"]);
      expect(s.browser, f).toHaveLength(25);
      expect(s.e2e, f).toHaveLength(4);
      expect(s.notes.join("\n"), f).toContain(`web/${f}`);
    }
    // One that a test imports is placed by the graph; the layering guard's fixtures are its test's.
    const placed = select({ ...input, graph: new Map([...graph, ["test/h.ts", new Set(["src/g.test.ts"])]]), files: [...files, "test/h.ts"], changed: ["web/test/h.ts"] });
    expect(placed.notes).toEqual([]);
    expect(of("web/test/fixtures/layering/src/index.ts").notes).toEqual([]);
  });

  it("a shared corpus is outside the Go module, where Go's test cache does not look: its tests run afresh", () => {
    expect(of("proto/testdata/recurrence/expand.json").go).toEqual(["-count=1", "./..."]);
    expect(of("proto/todopia/v1/sync.proto").go).toEqual(["./..."]);
  });

  it("every change has its commits scanned for secrets, a web or a phone one too", () => {
    for (const f of ["web/src/hop.ts", "server/internal/platform/db/x.go", "apps/ios/x.swift"]) expect(of(f).jobs, f).toContain("gitleaks");
  });

  it("the Caddy test only for deploy/, the phones' gates only by name, nothing for a document", () => {
    expect(of("deploy/Caddyfile").jobs).toEqual(expect.arrayContaining(["repo", "web-build", "test-caddy"]));
    expect(of("web/src/lib/features/goals/G.svelte").jobs).not.toContain("test-caddy");
    expect(of("apps/android/app/x.kt").notes.join()).toMatch(/make check-android/);
    expect(of("apps/android/app/x.kt").jobs).toEqual(["gitleaks"]);
    expect(of("docs/x.md", "web/src/lib/features/goals/AGENTS.md").jobs).toEqual([]);
  });

});

describe("changedFiles", () => {
  const git = (dir: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: dir, encoding: "utf8" });
  const write = (dir: string, f: string, text = "") => {
    mkdirSync(dirname(join(dir, f)), { recursive: true });
    writeFileSync(join(dir, f), text);
  };
  function repo(): string {
    const dir = mkdtempSync(join(tmpdir(), "tp-select-"));
    git(dir, "init", "-q", "-b", "main");
    for (const f of ["kept.ts", "gone.ts", "old name.ts"]) write(dir, f, `${f}\n`.repeat(5));
    git(dir, "add", ".");
    git(dir, "commit", "-qm", "base");
    return dir;
  }

  it("commits since the base, uncommitted edits, new, deleted and renamed files, names with a space", () => {
    const dir = repo();
    git(dir, "update-ref", "refs/remotes/origin/main", "HEAD");
    write(dir, "committed.ts");
    git(dir, "add", ".");
    git(dir, "commit", "-qm", "work");
    write(dir, "kept.ts", "edited");
    write(dir, "new file.test.ts");
    rmSync(join(dir, "gone.ts"));
    git(dir, "mv", "old name.ts", "new name.ts");
    const { base, changed, lines } = changedFiles(dir);
    expect(base).toBe("origin/main");
    expect(lines.get("kept.ts")).toEqual([[1, 1]]);
    expect(changed).toEqual(["committed.ts", "gone.ts", "kept.ts", "new file.test.ts", "new name.ts", "old name.ts"]);
  });

  it("without origin/main it compares with main and says so; with neither it names the problem", () => {
    const dir = repo();
    git(dir, "switch", "-qc", "work");
    write(dir, "x.ts");
    expect(changedFiles(dir)).toMatchObject({ base: "main", changed: ["x.ts"], notes: [expect.stringMatching(/no origin\/main/)] });
    git(dir, "branch", "-qD", "main");
    expect(() => changedFiles(dir)).toThrow(/TP_CHECK_BASE/);
  });
});

describe("the map of this repository", () => {
  const list = (d: string) => readdirSync(join(web, d));
  const mapped = new Set(Object.values(E2E_MAP).flat());

  it("knows every feature directory and every spec, and names no file that is gone", () => {
    const features = readdirSync(join(web, "src/lib/features"), { withFileTypes: true }).filter((d) => d.isDirectory());
    for (const f of features) expect(Object.keys(E2E_MAP), f.name).toContain(`web/src/lib/features/${f.name}`);
    const specs = ["e2e", "e2e-auth"].flatMap((d) => list(d).filter((f) => f.endsWith(".spec.ts")).map((f) => `${d}/${f}`));
    expect(specs.filter((s) => !mapped.has(s))).toEqual([]);
    expect([...mapped].filter((s) => !specs.includes(s))).toEqual([]);
  });

  it("the smoke set signs in, creates, drags, syncs an offline edit and undoes, in about 12 scenarios", () => {
    const smoke = scenarios(web).filter((s) => s.smoke);
    expect(smoke.length).toBeGreaterThanOrEqual(10);
    expect(smoke.length).toBeLessThanOrEqual(14);
    for (const word of [/sign in/, /creates tasks/, /calendar/, /offline/, /⌘Z/]) expect(smoke.some((s) => word.test(s.title)), String(word)).toBe(true);
  });
});
