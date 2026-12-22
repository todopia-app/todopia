// `make perf [BASE=main] [ONLY=zoom]`: is the change slower or faster than its base? Builds both, opens both in the full
// Chromium on the GPU and takes their times in turns on this machine (`scenarios.ts`), so heat moves both alike
// (docs/specs/2026-12-22-fast-tests-design.md §4.5, ADR 0089). By hand, on power, with nothing else running.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { judge } from "./verdict.mjs";

const web = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const root = resolve(web, "..");
const baseRef = process.env.BASE || "main";
const only = process.env.ONLY || "";
const PREFIX = "tp-perf-";

const git = (/** @type {string[]} */ ...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
const say = (/** @type {string} */ s) => console.log(`make perf: ${s}`);
/** Says why nothing was measured. @returns {never} */
const refuse = (/** @type {string} */ why, code = 3) => {
  say(why);
  process.exit(code);
};

if (spawnSync("pmset", ["-g", "batt"], { encoding: "utf8" }).stdout?.includes("'Battery Power'")) refuse("on battery, nothing was measured");

// The lock of scripts/check.sh, held until this process ends: neither runs beside the other. The kernel lock belongs to
// the open file, which perl gets as its descriptor 3 and leaves locked behind.
const lockFile = join(git("rev-parse", "--path-format=absolute", "--git-common-dir"), "tp-check.lock");
const lock = openSync(lockFile, "a");
const locked = spawnSync("perl", ["-MFcntl=:flock", "-e", 'open(my $fh, ">&=", 3) or exit 2; exit(flock($fh, LOCK_EX | LOCK_NB) ? 0 : 1)'], { stdio: ["ignore", "inherit", "inherit", lock] });
if (locked.status !== 0) refuse(`another check is running: ${readFileSync(lockFile, "utf8").trim() || lockFile}`);
writeFileSync(lockFile, `${root} (make perf, pid ${process.pid})\n`);

/** @type {Set<import("node:child_process").ChildProcess>} */
const running = new Set();
let stopping = false;

/** Runs a command in a process group of its own: Ctrl-C reaches it through `stop`, once. @param {string} cmd @param {string[]} args @param {{ cwd: string, env?: Record<string, string>, quiet?: boolean }} o */
function run(cmd, args, { cwd, env, quiet = true }) {
  return new Promise((done, fail) => {
    if (stopping) return fail(new Error("stopped"));
    const child = spawn(cmd, args, { cwd, env: { ...process.env, ...env }, detached: true, stdio: ["ignore", quiet ? "pipe" : "inherit", quiet ? "pipe" : "inherit"] });
    let out = "";
    for (const s of [child.stdout, child.stderr]) s?.on("data", (d) => (out += d));
    running.add(child);
    child.once("error", fail);
    child.once("close", (code, signal) => {
      running.delete(child);
      if (code === 0) done(undefined);
      else fail(new Error(stopping ? "stopped" : `${cmd} ${args.join(" ")}: ${signal ?? `exit ${code}`}\n${out.slice(-3000)}`));
    });
  });
}

const stop = () => {
  if (stopping) return;
  stopping = true;
  say("stopping");
  for (const c of running) c.kill("SIGINT"); // Playwright closes its browsers and the stack; the builds just end
};
for (const s of /** @type {const} */ (["SIGINT", "SIGTERM", "SIGHUP"])) process.on(s, stop);

const removeWorktree = (/** @type {string} */ dir) => {
  spawnSync("git", ["worktree", "remove", "--force", join(dir, "base")], { cwd: root });
  rmSync(dir, { recursive: true, force: true });
};
// What a killed run left behind (it could not clean up); under the lock no other run is alive.
for (const d of readdirSync(tmpdir())) if (d.startsWith(PREFIX)) removeWorktree(join(tmpdir(), d));
const leftover = execFileSync("docker", ["ps", "-aq", "--filter", "label=todopia-perf"], { encoding: "utf8" }).split("\n").filter(Boolean);
if (leftover.length) execFileSync("docker", ["rm", "-f", "-v", ...leftover]);

const tmp = mkdtempSync(join(tmpdir(), PREFIX));
const container = `tp-perf-${process.pid}`;
const started = Date.now();
let code = 0;
try {
  // Where the change left its base, so that what others merged since is not counted as the change.
  const base = git("merge-base", baseRef, "HEAD");
  const dirty = git("status", "--porcelain") ? " with uncommitted changes" : "";
  say(`base ${git("log", "-1", "--format=%h %s", base)}`);
  say(`change ${git("log", "-1", "--format=%h %s", "HEAD")}${dirty}`);

  const baseWeb = join(tmp, "base/web");
  git("worktree", "add", "--quiet", "--detach", join(tmp, "base"), base);
  const sameModules = readFileSync(join(baseWeb, "pnpm-lock.yaml"), "utf8") === readFileSync(join(web, "pnpm-lock.yaml"), "utf8");
  if (sameModules) symlinkSync(join(web, "node_modules"), join(baseWeb, "node_modules"));

  await Promise.all([
    run("pnpm", ["exec", "vite", "build", "--outDir", join(tmp, "change"), "--emptyOutDir"], { cwd: web }),
    (sameModules ? Promise.resolve() : run("pnpm", ["install", "--offline", "--frozen-lockfile"], { cwd: baseWeb })).then(() =>
      run(join(baseWeb, "node_modules/.bin/vite"), ["build"], { cwd: baseWeb }),
    ),
    run("go", ["build", "-o", join(tmp, "bin/"), "./cmd/server", "./cmd/worker"], { cwd: join(root, "server") }),
    run("docker", ["run", "--rm", "-d", "--name", container, "--label", "todopia-perf", "-p", "127.0.0.1::5432", "--tmpfs", "/var/lib/postgresql/data", "-e", "POSTGRES_USER=todopia", "-e", "POSTGRES_PASSWORD=todopia", "-e", "POSTGRES_DB=todopia", "postgres:17", "-c", "fsync=off", "-c", "synchronous_commit=off", "-c", "full_page_writes=off"], { cwd: root }),
  ]);
  // Twice: the image first starts a temporary server.
  for (let i = 0, ok = 0; ok < 2; i++) {
    if (stopping || i > 120) throw new Error(stopping ? "stopped" : "Postgres did not start");
    ok = spawnSync("docker", ["exec", container, "pg_isready", "-h", "127.0.0.1", "-U", "todopia"]).status === 0 ? ok + 1 : 0;
    await new Promise((r) => setTimeout(r, 250));
  }
  const address = execFileSync("docker", ["port", container, "5432/tcp"], { encoding: "utf8" }).split("\n").find((l) => l.startsWith("127.0.0.1:"));
  say(`built in ${Math.round((Date.now() - started) / 1000)}s, measuring`);

  const out = join(tmp, "samples");
  await run(join(web, "node_modules/.bin/playwright"), ["test", "-c", "perf/playwright.config.ts"], {
    cwd: web,
    env: {
      TESTDB_URL: `postgres://todopia:todopia@${address}/todopia?sslmode=disable`,
      TESTDB_CONTAINER: container,
      TP_SERVER_BIN: join(tmp, "bin/server"),
      TP_WORKER_BIN: join(tmp, "bin/worker"),
      TP_PERF_BASE: join(baseWeb, "dist"),
      TP_PERF_CHANGE: join(tmp, "change"),
      TP_PERF_OUT: out,
      TP_PERF_ONLY: only,
    },
  });
  const files = existsSync(out) ? readdirSync(out) : [];
  if (files.length === 0) throw new Error(`make perf: no scenario is called "${only}"`);
  if (process.env.TP_PERF_RAW) for (const f of files) console.log(readFileSync(join(out, f), "utf8").trim());
  const rows = files.toSorted().map((f) => {
    const { name, per, target, first, second } = JSON.parse(readFileSync(join(out, f), "utf8"));
    const { base, change, noise, word, percent } = judge(first, second);
    const ms = (/** @type {number} */ x) => `${x.toFixed(1)} ms`;
    return { what: `${name}, per ${per}`, base: ms(base), change: ms(change), "%": `${percent > 0 ? "+" : ""}${percent}`, verdict: word, noise: `${Math.round(noise * 100)} %`, "target (§12.1)": target };
  });
  console.log(table(rows));
  say(`done in ${Math.round((Date.now() - started) / 1000)}s; the main thread's processor time; a verdict needs more than the noise and 10 %, and to come again`);
} catch (e) {
  code = stopping ? 130 : 1;
  if (!stopping) console.error(e instanceof Error ? e.message : e);
} finally {
  spawnSync("docker", ["rm", "-f", "-v", container]);
  removeWorktree(tmp);
}
process.exit(code);

/** Rows as a Markdown table: it goes into the commit or the pull request as it is. @param {Record<string, string>[]} rows */
function table(rows) {
  const heads = Object.keys(rows[0] ?? {});
  const width = heads.map((h) => Math.max(h.length, ...rows.map((r) => (r[h] ?? "").length)));
  const line = (/** @type {string[]} */ cells) => `| ${cells.map((c, i) => c.padEnd(width[i] ?? 0)).join(" | ")} |`;
  return [line(heads), line(width.map((w) => "-".repeat(w))), ...rows.map((r) => line(heads.map((h) => r[h] ?? "")))].join("\n");
}
