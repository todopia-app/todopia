import { create } from "@bufbuild/protobuf";
import { flushSync } from "svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetUuidv7ForTest, uuidv7 } from "../core/id";
import { Op } from "../core/pb/todopia/sync/v1/entities_pb";
import { SnapshotSchema } from "../core/pb/todopia/sync/v1/sync_pb";
import { createSyncEngine, type SyncEngine } from "./index";
import { list, mut, settings, task } from "../../../test/sync-fixtures";

// The local-only engine (ADR 0042): the live demo's engine runs on a given snapshot, in memory, and never
// touches the network.

let engine: SyncEngine | undefined;
const connect = vi.fn(() => {
  throw new Error("connect called");
});
const fetchSpy = vi.fn(async () => {
  throw new Error("fetch called");
});

const snapshot = () =>
  create(SnapshotSchema, {
    syncId: 1n,
    lists: [list("inbox"), list("work")],
    tasks: [task("t1", { listId: "work", title: "Plan the week" }), task("t2", { listId: "inbox", title: "Call the bank" })],
    userSettings: [settings("s1", "u1")],
  });

function local(): SyncEngine {
  engine = createSyncEngine({
    workspaceId: "w1",
    baseUrl: "",
    connect: connect as unknown as (url: string) => WebSocket,
    fetch: fetchSpy as unknown as typeof fetch,
    local: { snapshot: snapshot() },
  });
  return engine;
}

beforeEach(() => {
  resetUuidv7ForTest();
  connect.mockClear();
  fetchSpy.mockClear();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
});
afterEach(async () => {
  await engine?.stop();
  engine = undefined;
  vi.useRealTimers();
});

describe("local engine", () => {
  it("shows the snapshot after start, offline and not durable", async () => {
    const e = local();
    await e.start();
    flushSync();
    expect([...e.tasks.keys()].sort()).toEqual(["t1", "t2"]);
    expect(e.lists.size).toBe(2);
    expect(e.settingsOf("u1")).toBeDefined();
    expect(e.status).toBe("offline");
    expect(e.durable).toBe(false);
  });

  it("has nothing older to pull: the archive is complete after start", async () => {
    const e = local();
    await e.start();
    flushSync();
    expect(e.archiveComplete).toBe(true);
  });

  it("never connects or fetches", async () => {
    const e = local();
    await e.start();
    e.mutate([mut(uuidv7(), Op.UPDATE, "t1", { task: { title: "Renamed" }, paths: ["title"] })]);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(connect).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("a mutation changes the visible state and stays pending", async () => {
    const e = local();
    await e.start();
    e.mutate([mut(uuidv7(), Op.UPDATE, "t1", { task: { title: "Renamed" }, paths: ["title"] })]);
    flushSync();
    expect(e.tasks.get("t1")?.title).toBe("Renamed");
    expect(e.pending).toBe(1);
  });

  it("a create and its purge leave nothing behind", async () => {
    const e = local();
    await e.start();
    e.mutate([mut(uuidv7(), Op.CREATE, "t3", { task: { listId: "work", title: "New" } })]);
    flushSync();
    expect(e.tasks.has("t3")).toBe(true);
    e.mutate([mut(uuidv7(), Op.PURGE, "t3")]);
    flushSync();
    expect(e.tasks.has("t3")).toBe(false);
  });

  it("300 renames of one task end on the last", async () => {
    const e = local();
    await e.start();
    for (let i = 0; i < 300; i++) e.mutate([mut(uuidv7(), Op.UPDATE, "t1", { task: { title: `T${i}` }, paths: ["title"] })]);
    flushSync();
    expect(e.tasks.get("t1")?.title).toBe("T299");
    expect(e.pending).toBe(300);
  });
});
