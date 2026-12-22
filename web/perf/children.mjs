// The programs `make perf` starts. Each has a process group of its own, so that a stop reaches what it started too (pnpm
// starts vite, Playwright the servers and the browsers), and a stop is over only when all of them are gone: what they
// leave can be taken away then.
import { spawn } from "node:child_process";

/** @param {{ graceMs?: number }} [o] how long an interrupted child may take to end by itself */
export function children({ graceMs = 10_000 } = {}) {
  /** @type {Map<import("node:child_process").ChildProcess, Promise<void>>} each with its end */
  const running = new Map();
  /** @type {Promise<void> | undefined} */
  let stopping;

  /** @param {NodeJS.Signals} signal */
  const kill = (signal) => {
    for (const { pid } of running.keys()) {
      if (pid === undefined) continue; // it never started
      try {
        process.kill(-pid, signal);
      } catch (e) {
        if (/** @type {NodeJS.ErrnoException} */ (e).code !== "ESRCH") throw e; // ESRCH: gone already
      }
    }
  };

  return {
    kill,
    get stopped() {
      return stopping !== undefined;
    },

    /**
     * Runs a command to its end. The output goes to the terminal when it is not `quiet`.
     * @param {string} cmd @param {string[]} args @param {{ cwd: string, env?: Record<string, string>, quiet?: boolean, onOutput?: (all: string) => void }} o
     * @returns {Promise<void>}
     */
    run(cmd, args, { cwd, env, quiet = true, onOutput }) {
      if (stopping) return Promise.reject(new Error("stopped"));
      const stdio = quiet ? /** @type {const} */ ("pipe") : /** @type {const} */ ("inherit");
      const child = spawn(cmd, args, { cwd, env: { ...process.env, ...env }, detached: true, stdio: ["ignore", stdio, stdio] });
      let out = "";
      for (const s of [child.stdout, child.stderr]) 
        s?.on("data", (d) => {
          out += d;
          onOutput?.(out);
        });
      return new Promise((done, fail) => {
        /** @type {() => void} */
        let ended = () => {};
        running.set(child, new Promise((r) => (ended = r)));
        const end = () => {
          running.delete(child);
          ended();
        };
        child.once("error", (e) => {
          if (child.pid === undefined) end();
          fail(e);
        });
        // "close", not "exit": what the child started and left behind still holds its output.
        child.once("close", (code, signal) => {
          end();
          if (code === 0) done();
          else fail(new Error(stopping ? "stopped" : `${cmd} ${args.join(" ")}: ${signal ?? `exit ${code}`}\n${out.slice(-3000)}`));
        });
      });
    },

    /** Interrupts every child, kills those that do not end in time, and returns when none is left. Nothing starts after it. */
    stop() {
      stopping ??= (async () => {
        kill("SIGINT");
        const late = setTimeout(() => kill("SIGKILL"), graceMs);
        await Promise.all(running.values());
        clearTimeout(late);
      })();
      return stopping;
    },
  };
}
