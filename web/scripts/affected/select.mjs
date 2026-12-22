#!/usr/bin/env node
// What `make check` runs for a change (docs/specs/2026-12-22-fast-tests-design.md §4.3): the jobs of scripts/check.sh
// and, for each test job, its files. GitHub runs everything; this picks what is most likely to fail, in 90 s.
//
//   node web/scripts/affected/select.mjs [--base <ref>] [--out <dir>]   prints the choice; --out writes the lists
//                                                                       (jobs, unit, browser, go, e2e), one name a
//                                                                       line, and the commit compared with (from)
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { E2E_MAP } from "./e2e-map.mjs";
import { buildGraph, codeFiles, reach } from "./graph.mjs";

/**
 * @typedef {{ file: string; line: number; title: string; smoke: boolean }} Scenario
 * @typedef {{ path: string; deps: string[] }} GoPackage
 * @typedef {{ base: string; jobs: string[]; unit: string[]; browser: string[]; go: string[]; e2e: string[]; leftOut: { browser: string[]; e2e: string[] }; notes: string[] }} Selection
 */

export const CAPS = { browser: 15, e2e: 25 };

const isDoc = (/** @type {string} */ f) => /\.md$|^docs\/|(^|\/)LICENSE/.test(f);
const isBrowserTest = (/** @type {string} */ f) => f.endsWith(".browser.test.ts");
const isUnitTest = (/** @type {string} */ f) => f.endsWith(".test.ts") && !f.endsWith(".browser.test.ts");
const isSpec = (/** @type {string} */ f) => f.endsWith(".spec.ts");
const under = (/** @type {string[]} */ files, /** @type {string[]} */ ...prefixes) => files.some((f) => prefixes.some((p) => f.startsWith(p)));

const GO_MODULE = "todopia/server";

/** The Go packages a change touches, with those that depend on them. @param {string[]} files @param {GoPackage[]} packages */
function goAffected(files, packages) {
  // Go's test cache does not look at files outside the module: a corpus that changed would give the old pass.
  if (files.some((f) => f.startsWith("proto/testdata/"))) return ["-count=1", "./..."];
  if (files.some((f) => /^server\/(go|tools)\.(mod|sum)$/.test(f) || f.startsWith("proto/"))) return ["./..."];
  const known = new Set(packages.map((p) => p.path));
  const hit = new Set();
  for (const f of files.filter((f) => f.startsWith("server/"))) {
    // The nearest package at or above the file: a corpus or an embedded template belongs to the one beside it.
    let dir = dirname(f);
    while (dir !== "server" && dir !== "." && !known.has(GO_MODULE + dir.slice("server".length))) dir = dirname(dir);
    if (dir !== "server" && dir !== ".") hit.add(GO_MODULE + dir.slice("server".length));
  }
  return packages.filter((p) => hit.has(p.path) || p.deps.some((d) => hit.has(d))).map((p) => p.path);
}

/** The specs of the longest key of `map` at or above the file. @param {string} file @param {Record<string, string[]>} map */
function mappedSpecs(file, map) {
  const key = Object.keys(map)
    .filter((k) => file === k || file.startsWith(`${k}/`))
    .sort((a, b) => b.length - a.length)[0];
  return key === undefined ? undefined : map[key];
}

/**
 * @param {{ changed: string[]; base: string; graph: Map<string, Set<string>>; files: string[]; goPackages: GoPackage[]; e2eMap: Record<string, string[]>; specs: Scenario[]; caps: { browser: number; e2e: number }; notes?: string[]; lines?: Map<string, [number, number][]> }} o
 * @returns {Selection}
 */
export function select({ base, graph, files, goPackages, e2eMap, specs, caps, ...o }) {
  const changed = o.changed.filter((f) => !isDoc(f));
  const notes = [...(o.notes ?? [])];
  const inWeb = changed.filter((f) => f.startsWith("web/")).map((f) => f.slice("web/".length));
  const proto = under(changed, "proto/");

  // web/: what the graph knows, what only the map knows, and the rest (configs, the lockfile, setup files).
  const known = new Set(files);
  const lost = inWeb.filter((f) => !known.has(f) && !graph.has(f) && !/\.(ts|svelte)$/.test(f) && !mappedSpecs(`web/${f}`, e2eMap));
  lost.push(...inWeb.filter((f) => /^[^/]+\.(ts|js|mjs)$/.test(f)));
  // Setup files and fakes: a config names them by a string, or a spec starts them, and every test may stand on them. The
  // sync suite runs whole for its own; the layering guard's fixtures are read by its test alone.
  const isSetup = (/** @type {string} */ f) => /^(test|e2e|e2e-auth)\//.test(f) && !/^test\/(sync-e2e|fixtures\/layering)/.test(f) && !/\.(test|spec)\.ts$/.test(f);
  lost.push(...inWeb.filter((f) => isSetup(f) && ![...reach(graph, [f]).keys()].some((r) => /\.(test|spec)\.ts$/.test(r))));
  for (const f of new Set(lost)) notes.push(`web/${f}: no import leads from it, so every unit test, some component tests and the smoke set run`);
  const steps = reach(graph, inWeb);
  const near = (/** @type {(f: string) => boolean} */ is) => [...steps].filter(([f]) => is(f) && known.has(f)).sort((a, b) => a[1] - b[1]);

  const everyUnit = lost.length > 0 || proto;
  const unit = everyUnit ? files.filter(isUnitTest) : near(isUnitTest).map(([f]) => f);

  // A changed test always runs: the cap is for the ones it only reaches.
  const component = near(isBrowserTest);
  if (component.length === 0 && lost.length > 0) component.push(...files.filter(isBrowserTest).slice(0, caps.browser).map((f) => /** @type {[string, number]} */ ([f, 1])));
  const own = component.filter(([, n]) => n === 0).length;
  const browser = component.slice(0, Math.max(own, caps.browser)).map(([f]) => f);

  const go = goAffected(changed, goPackages);

  const product = lost.length > 0 || proto || go.length > 0 || inWeb.some((f) => /^(src|public|app)\/|\.html$/.test(f) && !f.endsWith(".test.ts"));
  const id = (/** @type {Scenario} */ s) => `${s.file}:${s.line}`;
  const ofFile = (/** @type {string} */ f) => specs.filter((s) => s.file === f);
  // Of a changed spec: the scenarios edited, always; the rest when what they share was (a helper, an import), or it is new.
  const edited = [];
  const sharing = [];
  for (const f of inWeb.filter(isSpec)) {
    const own = ofFile(f);
    const at = o.lines?.get(`web/${f}`);
    if (!at) edited.push(...own);
    else {
      edited.push(...own.filter((s, i) => at.some(([from, to]) => to >= s.line && from < (own[i + 1]?.line ?? Infinity))));
      if (at.some(([from]) => from < (own[0]?.line ?? 0))) sharing.push(...own);
    }
  }
  const bySource = changed.flatMap((f) => (/\.test\.ts$|_test\.go$/.test(f) ? [] : (mappedSpecs(f, e2eMap) ?? [])));
  const byHelper = near(isSpec).flatMap(([f, n]) => (n > 0 ? [f] : []));
  const wanted = new Set([...edited, ...sharing, ...(product ? specs.filter((s) => s.smoke) : []), ...bySource.flatMap(ofFile), ...byHelper.flatMap(ofFile)].map(id));
  const e2e = [...wanted].slice(0, Math.max(edited.length, caps.e2e));

  const web = inWeb.length > 0;
  const deploy = under(changed, "deploy/");
  const sync = proto || under(changed, "web/src/lib/sync/", "web/test/", "server/internal/sync/", "server/internal/api/syncapi/", "web/vitest.sync");
  const jobs = Object.entries({
    gen: proto || changed.some((f) => /^server\/.*(\.sql|sqlc\.yaml)$/.test(f)),
    repo: proto || deploy || under(changed, "scripts/", "selfhost/", "Makefile", ".github/", ".gitleaks", "Dockerfile", "docker-compose"),
    gitleaks: changed.length > 0,
    "go-lint": go.length > 0,
    "go-test": go.length > 0,
    "go-bins": e2e.length > 0 || sync,
    "web-check": web || proto,
    "web-lint": web,
    "web-unit": unit.length > 0,
    "web-build": e2e.length > 0 || deploy,
    "test-caddy": deploy,
    "web-browser": browser.length > 0,
    "web-sync": sync,
    e2e: e2e.length > 0,
  })
    .filter(([, on]) => on)
    .map(([name]) => name);

  for (const [dir, gate] of [["apps/android/", "make check-android"], ["apps/ios/", "make check-ios"], ["integrations/raycast/", "make check-raycast"]])
    if (under(changed, /** @type {string} */ (dir))) notes.push(`${dir} changed: its gate is ${gate}, not run here`);

  return { base, jobs, unit, browser, go, e2e, leftOut: { browser: component.slice(browser.length).map(([f]) => f), e2e: [...wanted].slice(e2e.length) }, notes };
}

/**
 * The files that differ from the base: committed since it, edited, new, deleted, both names of a renamed one.
 * @param {string} repo @param {string} [asked] the base to compare with (TP_CHECK_BASE)
 */
export function changedFiles(repo, asked) {
  const git = (/** @type {string[]} */ ...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 1 << 28 });
  const exists = (/** @type {string} */ ref) => {
    try {
      git("rev-parse", "--verify", "--quiet", `${ref}^{commit}`);
      return true;
    } catch {
      return false; // git says so by its exit code
    }
  };
  const notes = [];
  let base = asked;
  if (base === undefined) {
    base = ["origin/main", "main"].find(exists);
    if (base === undefined) throw new Error("no origin/main and no main to compare with: name a base, TP_CHECK_BASE=<commit>");
    if (base === "main") notes.push("no origin/main here: compared with the local main");
  } else if (!exists(base)) throw new Error(`TP_CHECK_BASE=${base}: no such commit`);
  const from = git("merge-base", base, "HEAD").trim();
  const names = (/** @type {string} */ out) => out.split("\0").filter(Boolean);
  const changed = new Set([...names(git("diff", "--name-only", "--no-renames", "-z", from)), ...names(git("ls-files", "--others", "--exclude-standard", "-z"))]);
  // The lines each file has changed since the base, as they are now: `@@ -a,b +c,d @@`, no context.
  /** @type {Map<string, [number, number][]>} */
  const lines = new Map();
  let file = "";
  for (const l of git("-c", "core.quotePath=false", "diff", "--no-renames", "--no-color", "--no-ext-diff", "--src-prefix=a/", "--dst-prefix=b/", "-U0", from).split("\n")) {
    if (l.startsWith("+++ ")) file = l.slice("+++ b/".length).replace(/\t$/, "");
    const at = /^@@ -\S+ \+(\d+)(?:,(\d+))? @@/.exec(l);
    if (at) lines.set(file, [...(lines.get(file) ?? []), [Number(at[1]), Number(at[1]) + Math.max(1, Number(at[2] ?? 1)) - 1]]);
  }
  return { base, from, changed: [...changed].sort(), notes, lines };
}

/** Every scenario of the end-to-end suites with its line (Playwright runs `file:line`). @param {string} webDir @returns {Scenario[]} */
export function scenarios(webDir) {
  return ["e2e", "e2e-auth"].flatMap((dir) =>
    readdirSync(join(webDir, dir))
      .filter((f) => isSpec(f))
      .sort()
      .flatMap((f) => {
        const text = readFileSync(join(webDir, dir, f), "utf8");
        return [...text.matchAll(/^[ \t]*test\(\s*(["'`])(.*?)\1,(\s*\{\s*tag: "@smoke" \},)?/gm)].map((m) => ({
          file: `${dir}/${f}`,
          line: text.slice(0, m.index).split("\n").length,
          title: /** @type {string} */ (m[2]),
          smoke: m[3] !== undefined,
        }));
      }),
  );
}

/** @param {string} repo @returns {GoPackage[]} */
function goPackages(repo) {
  const out = execFileSync("go", ["list", "-test", "-tags=integration", "-f", '{{if not .ForTest}}{{.ImportPath}}{{else}}{{.ForTest}}{{end}}|{{join .Deps " "}}', "./..."], { cwd: join(repo, "server"), encoding: "utf8", maxBuffer: 1 << 28 });
  /** @type {Map<string, Set<string>>} */
  const deps = new Map();
  for (const line of out.trim().split("\n")) {
    const [path = "", list = ""] = line.split("|");
    if (path.endsWith(".test")) continue; // the test's main package: its test variants say the same
    const set = deps.get(path) ?? new Set();
    for (const d of list.split(" ")) if (d.startsWith(GO_MODULE)) set.add(d);
    deps.set(path, set);
  }
  return [...deps].map(([path, set]) => ({ path, deps: [...set] }));
}

/** @param {Selection} s @param {string[]} changed */
function describe(s, changed) {
  const left = (/** @type {string} */ what, /** @type {string[]} */ list) => (list.length ? [`left to GitHub, ${list.length} ${what}: ${list.join(" ")}`] : []);
  return [
    `make check: ${changed.length} file(s) differ from ${s.base}`,
    ...s.notes.map((n) => `  ${n}`),
    s.jobs.length ? `  jobs: ${s.jobs.join(" ")}` : "  nothing to check",
    `  tests: ${s.unit.length} unit files, ${s.browser.length} component files, ${s.go.at(-1) === "./..." ? "all" : s.go.length} Go packages, ${s.e2e.length} scenarios`,
    ...[...left("component files", s.leftOut.browser), ...left("scenarios", s.leftOut.e2e)].map((l) => `  ${l}`),
  ].join("\n");
}

if (process.argv[1] && existsSync(process.argv[1]) && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { base: { type: "string" }, out: { type: "string" } } });
  const web = fileURLToPath(new URL("../..", import.meta.url));
  const repo = resolve(web, "..");
  try {
    const diff = changedFiles(repo, values.base);
    const s = select({
      ...diff,
      graph: buildGraph(web),
      files: codeFiles(web),
      goPackages: under(diff.changed, "server/") ? goPackages(repo) : [],
      e2eMap: E2E_MAP,
      specs: scenarios(web),
      caps: CAPS,
    });
    console.log(describe(s, diff.changed));
    if (values.out) writeFileSync(join(values.out, "from"), diff.from);
    if (values.out) for (const k of /** @type {const} */ (["jobs", "unit", "browser", "go", "e2e"])) writeFileSync(join(values.out, k), s[k].map((l) => `${l}\n`).join(""));
  } catch (e) {
    console.error(`make check: ${e instanceof Error ? e.message : e}`);
    process.exit(2);
  }
}
