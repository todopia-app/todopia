import { describe, expect, it, vi } from "vitest";
import { computerNotice, onFirstTask } from "./first-task";

// The moment a phone says that the plan is on the computer too: the account's first task, once.

function fakeEngine(ids: string[] = []) {
  const cbs = new Set<() => void>();
  const tasks = new Map(ids.map((id) => [id, {}]));
  const engine = { tasks, onChange: (cb: () => void) => (cbs.add(cb), () => void cbs.delete(cb)) };
  return { engine: engine as unknown as Parameters<typeof onFirstTask>[0], tasks, change: () => [...cbs].forEach((cb) => cb()), watchers: cbs };
}

describe("onFirstTask", () => {
  it("calls once, at the first task, and stops watching", () => {
    const f = fakeEngine();
    const first = vi.fn();
    onFirstTask(f.engine, first);
    f.tasks.set("t1", {});
    f.change();
    f.tasks.set("t2", {});
    f.change();
    expect(first).toHaveBeenCalledTimes(1);
    expect(f.watchers.size).toBe(0);
  });

  it("waits through a change that brings no task (a new list)", () => {
    const f = fakeEngine();
    const first = vi.fn();
    onFirstTask(f.engine, first);
    f.change();
    expect(first).not.toHaveBeenCalled();
    f.tasks.set("t1", {});
    f.change();
    expect(first).toHaveBeenCalledTimes(1);
  });

  it("never calls for an account that has a task already", () => {
    const f = fakeEngine(["old"]);
    const first = vi.fn();
    onFirstTask(f.engine, first);
    f.tasks.set("t2", {});
    f.change();
    expect(first).not.toHaveBeenCalled();
  });

  it("stops when asked", () => {
    const f = fakeEngine();
    const first = vi.fn();
    onFirstTask(f.engine, first)();
    f.tasks.set("t1", {});
    f.change();
    expect(first).not.toHaveBeenCalled();
  });
});

it("the notice names the site the person is on", () => {
  expect(computerNotice("todopia.app")).toBe("Your plan is on your computer too: todopia.app");
});
