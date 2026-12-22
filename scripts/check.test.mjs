// scripts/check.sh's own rules (ADR 0089), with a fake `pmset`, `docker` and a tiny repository: no container, no test runs.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));

/** A repository with the check's own files, a web test and a document, all on origin/main. */
function repo() {
  const dir = mkdtempSync(join(tmpdir(), "tp-check-test-"));
  const put = (f, text = "") => {
    mkdirSync(dirname(join(dir, f)), { recursive: true });
    writeFileSync(join(dir, f), text);
  };
  cpSync(join(root, "scripts/check.sh"), join(dir, "scripts/check.sh"));
  cpSync(join(root, "web/scripts"), join(dir, "web/scripts"), { recursive: true });
  put("web/src/a.ts", "export const a = 1;");
  put("web/src/a.test.ts", 'import "./a";');
  for (const d of ["web/e2e", "web/e2e-auth", "server"]) put(`${d}/.keep`);
  put("README.md", "x");
  const git = (...a) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: dir });
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("commit", "-qm", "base");
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  return { dir, put };
}

/** Runs the check with `tools` (name → script body) alone on PATH before the system's few. */
function check(dir, tools, env = {}, args = []) {
  const bin = mkdtempSync(join(tmpdir(), "tp-check-bin-"));
  const called = join(bin, "called");
  for (const [name, body] of Object.entries({ docker: "exit 1", pnpm: "exit 0", ...tools })) {
    if (body === null) continue;
    writeFileSync(join(bin, name), `#!/bin/sh\necho "${name} $*" >>"${called}"\n${body}\n`);
    chmodSync(join(bin, name), 0o755);
  }
  // A PATH of links, so that a tool left out (`pmset: null`, as on Linux) is really absent.
  for (const t of ["bash", "sh", "git", "perl", "awk", "sed", "grep", "date", "mktemp", "dirname", "rm", "cat", "tr", "wc", "seq", "sleep", "xargs", "tail", "head", "env", "sort", "getconf", "lsof", "uname", "touch"]) {
    const at = spawnSync("/bin/sh", ["-c", `command -v ${t}`], { encoding: "utf8" }).stdout.trim();
    if (at.startsWith("/") && !existsSync(join(bin, t))) symlinkSync(at, join(bin, t));
  }
  symlinkSync(process.execPath, join(bin, "node"));
  const r = spawnSync(join(dir, "scripts/check.sh"), args, { cwd: dir, encoding: "utf8", env: { HOME: process.env.HOME, TMPDIR: bin, PATH: bin, ...env } });
  const calls = existsSync(called) ? execFileSync("cat", [called], { encoding: "utf8" }) : "";
  rmSync(bin, { recursive: true, force: true });
  return { code: r.status, out: r.stdout + r.stderr, calls };
}

const battery = "echo \"Now drawing from 'Battery Power'\"";
const mains = "echo \"Now drawing from 'AC Power'\"";
const edited = () => {
  const r = repo();
  r.put("web/src/a.ts", "export const a = 2;");
  return r;
};

test("on battery: it prints what it would run, starts nothing and exits 3", () => {
  const { dir } = edited();
  for (const [env, args] of [[{}, []], [{ TP_CHECK_ONLY: "go-test" }, []], [{}, ["full"]]]) {
    const r = check(dir, { pmset: battery }, env, args);
    assert.equal(r.code, 3, r.out);
    assert.match(r.out, /on battery/);
    assert.doesNotMatch(r.calls, /docker|pnpm/);
  }
  assert.match(check(dir, { pmset: battery }).out, /jobs: .*web-unit/);
});

test("on battery with TP_ON_BATTERY=1, on mains, and where there is no pmset (Linux): it runs", () => {
  const { dir } = edited();
  for (const [pmset, env] of [[battery, { TP_ON_BATTERY: "1" }], [mains, {}], [null, {}]]) {
    const r = check(dir, { pmset }, { ...env, TP_CHECK_ONLY: "web-unit" });
    assert.equal(r.code, 0, r.out);
    assert.match(r.calls, /pnpm test/);
    assert.doesNotMatch(r.calls, /docker run/, "web-unit needs no container");
  }
});

test("by default only the files the change reaches run, with half the cores", () => {
  const { dir } = edited();
  const r = check(dir, { pmset: mains, getconf: "echo 10" });
  assert.match(r.calls, /pnpm exec vitest run .*src\/a\.test\.ts/, r.out);
  assert.doesNotMatch(r.calls, /webkit|budget|coverage/);
});

test("four jobs run at a time, and a place that comes free is taken", () => {
  const { dir } = repo();
  // Each pnpm says how many of them run beside it.
  const pnpm = 'touch "$TMPDIR/on.$$"\nset -- "$TMPDIR"/on.*\necho "beside $#" >>"$TMPDIR/called"\nsleep 0.5\nrm "$TMPDIR/on.$$"';
  const names = ["web-check", "web-lint", "web-unit", "web-cover-imports", "web-build"];
  const most = (env) => {
    const r = check(dir, { pmset: mains, pnpm }, { TP_CHECK_ONLY: names.join(), ...env });
    assert.equal(r.code, 0, r.out);
    for (const n of names) assert.match(r.out, new RegExp(`ok +${n} `));
    return Math.max(...[...r.calls.matchAll(/beside (\d+)/g)].map((m) => Number(m[1])));
  };
  assert.equal(most({}), 4);
  assert.equal(most({ TP_CHECK_JOBS: "1" }), 1);
  assert.equal(most({ CI: "true" }), 5, "a hosted runner has only the jobs its workflow names");
});

test("nothing to check: exit 0, no container", () => {
  const { dir, put } = repo();
  put("README.md", "y");
  const r = check(dir, { pmset: mains });
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /nothing to check/);
  assert.doesNotMatch(r.calls, /docker/);
});

test("a selection that fails is a failed check, never an empty one", () => {
  const { dir } = edited();
  const r = check(dir, { pmset: mains }, { TP_CHECK_BASE: "no-such-commit" });
  assert.equal(r.code, 2, r.out);
  assert.match(r.out, /no-such-commit/);
});
