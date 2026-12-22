import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { children } from "./children.mjs";

/** A shell that starts a child of its own, says both pids and waits: both must be gone after a stop. */
const nested = (trap = "") => ["-c", `${trap} sleep 60 & echo $$ $!; wait`];
/** Not a zombie either: a program that has ended stays in the process table until its parent has asked how. */
const alive = (pid: number) => /^[^ZE]+$/.test(spawnSync("ps", ["-o", "stat=", "-p", String(pid)], { encoding: "utf8" }).stdout.trim());
const cwd = process.cwd();

describe("children", () => {
  it("a stop ends every child with what it started, before it returns", async () => {
    const c = children({ graceMs: 5000 });
    let pids: number[] = [];
    const long = c.run("sh", nested(), { cwd, onOutput: (s) => (pids = s.trim().split(" ").map(Number)) });
    long.catch(() => {}); // awaited below
    await expect(c.run("sh", ["-c", "echo no; exit 3"], { cwd })).rejects.toThrow(/exit 3\nno/);
    await expect.poll(() => pids.length).toBe(2);
    await c.stop();
    expect(pids.filter(alive)).toEqual([]);
    await expect(long).rejects.toThrow("stopped");
    await expect(c.run("true", [], { cwd })).rejects.toThrow("stopped");
  });

  it("a child that ignores the interrupt is killed after the grace", async () => {
    const c = children({ graceMs: 200 });
    let pids: number[] = [];
    const long = c.run("sh", nested("trap '' INT;"), { cwd, onOutput: (s) => (pids = s.trim().split(" ").map(Number)) });
    long.catch(() => {}); // awaited below
    await expect.poll(() => pids.length).toBe(2);
    await c.stop();
    expect(pids.filter(alive)).toEqual([]);
  });

  it("a command that is not there fails, and leaves nothing to wait for", async () => {
    const c = children({ graceMs: 60_000 });
    await expect(c.run("no-such-command", [], { cwd })).rejects.toThrow(/ENOENT/);
    await c.stop();
  });
});
