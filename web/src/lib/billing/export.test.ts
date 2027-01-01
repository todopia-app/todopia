import { describe, expect, it, vi } from "vitest";
import { create, toBinary } from "@bufbuild/protobuf";
import { TaskStatus, type Task, type TaskTag } from "../core/pb/todopia/sync/v1/entities_pb";
import { ArchivePageSchema } from "../core/pb/todopia/sync/v1/sync_pb";
import { attachment, goal, goalCheckin, lifeRecord, list, settings, tag, task, taskTag, ts } from "../../../test/sync-fixtures";
import { archivePages, buildExport, download, exportFileName, EXPORT_SCHEMA, REVOKE_AFTER_MS, YIELD_EVERY, type ArchivePageLike, type ExportSource } from "./export";

// The JSON export (billing spec §5.4): the store, the device archive and the server's archive pages, one file.

function source(o: { tasks?: Task[]; archived?: { tasks: Task[]; links: TaskTag[] }[] } = {}): ExportSource {
  const pages = o.archived ?? [];
  const trashed = goal("goal-old", { title: "Old goal", deletedAt: ts(5), trashBatchId: "b1" });
  return {
    lists: new Map([["l1", list("l1", { name: "Inbox" })]]),
    tasks: new Map((o.tasks ?? [task("t1", { listId: "l1", title: "Buy milk" })]).map((t) => [t.id, t])),
    tags: new Map([["g1", tag("g1", { name: "home" })]]),
    taskTags: new Map([["k1", taskTag("t1", "g1", { id: "k1" })]]),
    settings: new Map([["s1", settings("s1", "u1", { weekStart: 1 })]]),
    // Live goals only, as the engine's `goals`; a trashed goal is read through its batch.
    goals: new Map([["goal-1", goal("goal-1", { title: "50k subscribers" })]]),
    checkins: new Map([
      ["c1", goalCheckin("c1", "goal-1", { value: 120 })],
      ["c2", goalCheckin("c2", "goal-old", { value: 3, deletedAt: ts(5), trashBatchId: "b1" })],
    ]),
    lifeRecords: new Map([
      ["r1", lifeRecord("r1", "habits", "read", { name: "Read", goal: 10 })],
      ["r2", lifeRecord("r2", "notes", "odd", "{no JSON")],
    ]),
    trashBatches: () => ["b1"],
    inBatch: (b: string) => ({ goals: b === "b1" ? [trashed] : [] }),
    attachments: () => [attachment("a1", { taskId: "t1", name: "photo.png", mime: "image/png", sizeBytes: 1234n, waveform: new Uint8Array([1, 2]) })],
    archived: vi.fn(async (after: unknown) => {
      const i = (after as number | undefined) ?? 0;
      const page = pages[i] ?? { tasks: [], links: [] };
      return i + 1 < pages.length ? { ...page, next: i + 1 } : page;
    }),
  };
}

const read = async (blob: Blob) => JSON.parse(await blob.text()) as Record<string, unknown> & { tasks: { id: string; title?: string }[] };
const noArchive = async (): Promise<ArchivePageLike> => ({ tasks: [], taskTags: [], nextCursor: "" });

describe("buildExport", () => {
  it("writes the schema-versioned shape: lists, tasks, tags, links, settings, goals, check-ins and attachments' metadata", async () => {
    const now = new Date(2026, 11, 4, 9, 30);
    const r = await buildExport(source(), noArchive, now);
    const data = await read(r.blob);
    expect(r.blob.type).toBe("application/json");
    expect(data.schema).toBe(EXPORT_SCHEMA);
    expect(data.exportedAt).toBe(now.toISOString());
    expect(data.complete).toBe(true);
    expect(Object.keys(data)).toEqual(["schema", "exportedAt", "complete", "lists", "tasks", "tags", "taskTags", "settings", "goals", "goalCheckins", "lifeRecords", "attachments"]);
    expect(data.tasks).toEqual([expect.objectContaining({ id: "t1", title: "Buy milk", listId: "l1" })]);
    expect(data.lists).toEqual([expect.objectContaining({ id: "l1", name: "Inbox" })]);
    expect(data.tags).toEqual([expect.objectContaining({ id: "g1", name: "home" })]);
    expect(data.taskTags).toEqual([expect.objectContaining({ id: "k1", taskId: "t1", tagId: "g1" })]);
    expect(data.settings).toEqual([expect.objectContaining({ id: "s1", userId: "u1" })]);
    // Goals and their check-ins, the trash included (ADR 0064: an account without access stays exportable).
    expect(data.goals).toEqual([expect.objectContaining({ id: "goal-1", title: "50k subscribers" }), expect.objectContaining({ id: "goal-old", title: "Old goal", trashBatchId: "b1" })]);
    expect(data.goalCheckins).toEqual([expect.objectContaining({ id: "c1", goalId: "goal-1", value: 120 }), expect.objectContaining({ id: "c2", goalId: "goal-old", value: 3 })]);
    // The life pages' records, their words as JSON; one that cannot be read keeps its text.
    expect(data.lifeRecords).toEqual([
      expect.objectContaining({ collection: "habits", key: "read", data: { name: "Read", goal: 10 } }),
      expect.objectContaining({ collection: "notes", key: "odd", data: "{no JSON" }),
    ]);
    // Metadata only: the name, type, size and ids; no bytes and no waveform.
    expect(data.attachments).toEqual([expect.objectContaining({ id: "a1", taskId: "t1", name: "photo.png", mime: "image/png", sizeBytes: "1234" })]);
    expect((data.attachments as Record<string, unknown>[])[0]).not.toHaveProperty("waveform");
    expect(r.tasks).toBe(1);
  });

  it("adds the device archive's old done tasks and follows the server's archive pages until the cursor is empty", async () => {
    const done = (id: string) => task(id, { listId: "l1", title: id, status: TaskStatus.DONE });
    const s = source({ archived: [{ tasks: [done("d1")], links: [] }, { tasks: [done("d2"), task("t1", { title: "stale copy" })], links: [] }] });
    const pages: Record<string, ArchivePageLike> = {
      "": { tasks: [done("d2"), done("d3")], taskTags: [taskTag("d3", "g1", { id: "k3" })], nextCursor: "c2" },
      c2: { tasks: [done("d4")], taskTags: [], nextCursor: "" },
    };
    const fetchArchive = vi.fn(async (cursor: string) => pages[cursor]!);
    const r = await buildExport(s, fetchArchive);
    expect(fetchArchive.mock.calls.map((c) => c[0])).toEqual(["", "c2"]);
    expect(s.archived).toHaveBeenCalledTimes(2);
    const data = await read(r.blob);
    expect(data.tasks.map((t) => t.id).sort()).toEqual(["d1", "d2", "d3", "d4", "t1"]);
    // The store's row wins over an archive copy of the same task.
    expect(data.tasks.find((t) => t.id === "t1")?.title).toBe("Buy milk");
    expect((data.taskTags as { id: string }[]).map((l) => l.id).sort()).toEqual(["k1", "k3"]);
    expect(r.complete).toBe(true);
  });

  it("offline: the file holds what the device has and says it is not complete", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const r = await buildExport(source(), async () => Promise.reject(new TypeError("Failed to fetch")));
    expect(r.complete).toBe(false);
    expect((await read(r.blob)).complete).toBe(false);
    expect((await read(r.blob)).tasks).toHaveLength(1);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });
});

describe("buildExport, large and failing", () => {
  it("yields to the event loop every YIELD_EVERY rows and writes compact JSON", async () => {
    const many = Array.from({ length: YIELD_EVERY * 3 + 7 }, (_, i) => task(`t${i}`, { listId: "l1", title: `Task ${i}` }));
    const pause = vi.fn(async () => {});
    const r = await buildExport(source({ tasks: many }), noArchive, new Date(), pause);
    // Rows: 1 list + 1507 tasks + 1 tag + 1 link + 1 setting + 2 records + 1 attachment = 1514 → 3 pauses.
    expect(pause).toHaveBeenCalledTimes(3);
    const text = await r.blob.text();
    expect(text).not.toContain("\n");
    expect((JSON.parse(text) as { tasks: unknown[] }).tasks).toHaveLength(many.length);
  });

  it("a device archive that cannot be read: the rest is exported and marked incomplete", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const s = source();
    s.archived = vi.fn(async () => Promise.reject(new Error("IndexedDB closed")));
    const fetchArchive = vi.fn(noArchive);
    const r = await buildExport(s, fetchArchive);
    expect(r.complete).toBe(false);
    expect(fetchArchive).toHaveBeenCalled(); // the server's archive is still read
    expect((await read(r.blob)).tasks).toHaveLength(1);
    warn.mockRestore();
  });
});

describe("exportFileName", () => {
  it("is todopia-export-YYYY-MM-DD.json on the local day", () => {
    expect(exportFileName(new Date(2026, 0, 5, 23, 59))).toBe("todopia-export-2026-01-05.json");
  });
});

describe("archivePages", () => {
  it("GETs /sync/archive with the cursor and the protocol, and decodes the page", async () => {
    const body = toBinary(ArchivePageSchema, create(ArchivePageSchema, { tasks: [task("d1")], nextCursor: "n" }));
    const doFetch = vi.fn(async () => new Response(body, { status: 200 }));
    const page = await archivePages("w 1", 10, doFetch as unknown as typeof fetch)("c/1");
    expect(page.nextCursor).toBe("n");
    expect(page.tasks.map((t) => t.id)).toEqual(["d1"]);
    const [url, init] = doFetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/sync/archive?ws=w%201&kind=done&cursor=c%2F1");
    expect((init.headers as Record<string, string>)["X-TP-Protocol"]).toBe("10");
  });

  it("throws on a refusal, so the export reports itself incomplete", async () => {
    const doFetch = vi.fn(async () => new Response("", { status: 429 }));
    await expect(archivePages("w", 10, doFetch as unknown as typeof fetch)("")).rejects.toThrow("429");
  });
});

describe("download", () => {
  it("keeps the file's URL for a few seconds after the click: Safari drops a download whose URL is revoked early", () => {
    vi.useFakeTimers();
    try {
      const create = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:x");
      const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
      const click = vi.fn();
      const a = { click, remove: vi.fn(), style: {} as CSSStyleDeclaration } as unknown as HTMLAnchorElement;
      const doc = { createElement: () => a, body: { append: vi.fn() } } as unknown as Document;
      download(new Blob(["{}"]), "todopia.json", doc);
      expect(click).toHaveBeenCalledOnce();
      expect(REVOKE_AFTER_MS).toBeGreaterThanOrEqual(2_000);
      vi.advanceTimersByTime(REVOKE_AFTER_MS - 1);
      expect(revoke).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(revoke).toHaveBeenCalledWith("blob:x");
      create.mockRestore();
      revoke.mockRestore();
    } finally {
      vi.useRealTimers();
    }
  });
});
