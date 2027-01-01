import { site } from "../core/site";
import { fromBinary, toJson, type JsonValue } from "@bufbuild/protobuf";
import {
  AttachmentSchema,
  GoalCheckinSchema,
  GoalSchema,
  LifeRecordSchema,
  ListSchema,
  TagSchema,
  TaskSchema,
  TaskTagSchema,
  UserSettingsSchema,
  type Attachment,
  type Goal,
  type GoalCheckin,
  type LifeRecord,
  type List,
  type Tag,
  type Task,
  type TaskTag,
  type UserSettings,
} from "../core/pb/todopia/sync/v1/entities_pb";
import { ArchivePageSchema } from "../core/pb/todopia/sync/v1/sync_pb";

// The account's data as one JSON file (billing spec §5.4, "Export"), for every account at any time: with or without
// access, offline too. It reads what the device holds — the store (every list, task, tag, link, setting, goal, goal
// check-in and attachment's metadata, the trash included) and the device archive of old done tasks — and then the server's archive
// page by page (`GET /sync/archive`, ADR 0014), so a fresh sign-in exports everything. A failed archive read (the
// device's or the server's) is no failed export: the file holds what could be read and `complete` says it lacks the
// rest. Attachment bytes stay out (one by one from the editor). The UI never freezes: the conversion yields to a
// macrotask every `YIELD_EVERY` rows, and the JSON has no indentation (a third of the size, a third of the work).

/** The shape's version: a reader checks it before reading the rest. */
export const EXPORT_SCHEMA = 1;

/** One page of the server's archive of old done tasks; `nextCursor` empty on the last. */
export interface ArchivePageLike {
  tasks: readonly Task[];
  taskTags: readonly TaskTag[];
  nextCursor: string;
}

/** What the export reads of the engine (`SyncEngine`). */
export interface ExportSource {
  readonly lists: ReadonlyMap<string, List>;
  readonly tasks: ReadonlyMap<string, Task>;
  readonly tags: ReadonlyMap<string, Tag>;
  readonly taskTags: ReadonlyMap<string, TaskTag>;
  readonly settings: ReadonlyMap<string, UserSettings>;
  /** The live goals: a trashed goal is not here, so the export reads it through its trash batch. */
  readonly goals: ReadonlyMap<string, Goal>;
  /** Every check-in, those trashed with their goal included. */
  readonly checkins: ReadonlyMap<string, GoalCheckin>;
  /** The life pages' records (ADR 0096); their pictures stay out, as attachments' bytes do. */
  readonly lifeRecords: ReadonlyMap<string, LifeRecord>;
  trashBatches(): readonly string[];
  inBatch(batch: string): { readonly goals: readonly Goal[] };
  attachments(): Iterable<Attachment>;
  archived(after: unknown, limit: number): Promise<{ tasks: Task[]; links: TaskTag[]; next?: unknown }>;
}

export interface ExportResult {
  blob: Blob;
  /** False when the server's archive could not be read to its end (offline): old done tasks may be missing. */
  complete: boolean;
  /** How many tasks the file holds. */
  tasks: number;
}

/** The archive's longest walk: a cursor that never ends (a server bug) stops here instead of looping. */
const MAX_PAGES = 10_000;

/** Rows converted between two yields to the event loop. */
export const YIELD_EVERY = 500;

const yieldToLoop = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const OPTS = { alwaysEmitImplicit: false } as const;

/** The file's name for the day `now` (local): `todopia-export-YYYY-MM-DD.json`. */
export function exportFileName(now: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${site.key === "todopia" ? "todopia" : "chill-planner"}-export-${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}.json`;
}

export async function buildExport(
  source: ExportSource,
  fetchArchive: (cursor: string) => Promise<ArchivePageLike>,
  now: Date = new Date(),
  pause: () => Promise<void> = yieldToLoop,
): Promise<ExportResult> {
  const tasks = new Map<string, Task>(source.tasks);
  const links = new Map<string, TaskTag>(source.taskTags);
  const addArchived = (ts: readonly Task[], ls: readonly TaskTag[]) => {
    for (const t of ts) if (!tasks.has(t.id)) tasks.set(t.id, t);
    for (const l of ls) if (!links.has(l.id)) links.set(l.id, l);
  };

  let complete = true;
  // The device archive (IndexedDB): what this device holds, offline included.
  try {
    let after: unknown;
    do {
      const page = await source.archived(after, 500);
      addArchived(page.tasks, page.links);
      after = page.next;
    } while (after !== undefined);
  } catch (e) {
    console.warn("export: the device archive could not be read; the file holds the rest", e);
    complete = false;
  }

  // The server's archive: everything else.
  let cursor = "";
  try {
    for (let i = 0; i < MAX_PAGES; i++) {
      const page = await fetchArchive(cursor);
      addArchived(page.tasks, page.taskTags);
      cursor = page.nextCursor;
      if (cursor === "") break;
    }
  } catch (e) {
    console.warn("export: the server's archive could not be read; the file holds what this device has", e);
    complete = false;
  }

  let since = 0;
  const json = async <T>(schema: Parameters<typeof toJson>[0], rows: Iterable<T>, edit?: (j: Record<string, JsonValue>) => void): Promise<JsonValue[]> => {
    const out: JsonValue[] = [];
    for (const r of rows) {
      const j = toJson(schema, r as never, OPTS);
      edit?.(j as Record<string, JsonValue>);
      out.push(j);
      if (++since >= YIELD_EVERY) {
        since = 0;
        await pause();
      }
    }
    return out;
  };
  const data = {
    schema: EXPORT_SCHEMA,
    exportedAt: now.toISOString(),
    complete,
    lists: await json(ListSchema, source.lists.values()),
    tasks: await json(TaskSchema, tasks.values()),
    tags: await json(TagSchema, source.tags.values()),
    taskTags: await json(TaskTagSchema, links.values()),
    settings: await json(UserSettingsSchema, source.settings.values()),
    goals: await json(GoalSchema, goalsOf(source)),
    goalCheckins: await json(GoalCheckinSchema, source.checkins.values()),
    lifeRecords: await json(LifeRecordSchema, source.lifeRecords.values(), (j) => (j.data = readable(j.data))),
    // Metadata only: the waveform is a drawing aid, not data.
    attachments: await json(AttachmentSchema, source.attachments() as Iterable<Attachment>, (j) => delete j.waveform),
  };
  return { blob: new Blob([JSON.stringify(data)], { type: "application/json" }), complete, tasks: tasks.size };
}

/** A record's words as JSON inside the JSON, not as a text of it; one that cannot be read stays as it is. */
function readable(data: JsonValue | undefined): JsonValue {
  try {
    return JSON.parse(String(data)) as JsonValue;
  } catch {
    return data ?? null;
  }
}

/** Every goal the store holds: the live ones, then those in the trash, batch by batch. */
function goalsOf(source: ExportSource): Goal[] {
  const out = new Map<string, Goal>(source.goals);
  for (const b of source.trashBatches()) for (const g of source.inBatch(b).goals) if (!out.has(g.id)) out.set(g.id, g);
  return [...out.values()];
}

/**
 * The server's archive pages of the workspace (`GET /sync/archive`, kind `done`), cookies only; `protocol` is the sync
 * protocol the request names (`X-TP-Protocol`, the sync layer's `PROTOCOL_VERSION`: the server refuses an older one).
 */
export function archivePages(workspaceId: string, protocol: number, doFetch: typeof fetch = (...a) => globalThis.fetch(...a)): (cursor: string) => Promise<ArchivePageLike> {
  return async (cursor) => {
    const res = await doFetch(`/sync/archive?ws=${encodeURIComponent(workspaceId)}&kind=done&cursor=${encodeURIComponent(cursor)}`, {
      credentials: "same-origin",
      headers: { Accept: "application/x-protobuf", "X-TP-Protocol": String(protocol) },
    });
    if (res.status !== 200) throw new Error(`export: GET /sync/archive answered ${res.status}`);
    return fromBinary(ArchivePageSchema, new Uint8Array(await res.arrayBuffer()));
  };
}

/** How long the file's object URL outlives the click: Safari drops a download whose URL is revoked early. */
export const REVOKE_AFTER_MS = 10_000;

/** Hands the file to the browser as a download. */
export function download(blob: Blob, name: string, doc: Document = document): void {
  const url = URL.createObjectURL(blob);
  const a = doc.createElement("a");
  a.href = url;
  a.download = name;
  a.style.display = "none";
  doc.body.append(a);
  a.click();
  a.remove();
  // Not in the click's turn: Safari reads the URL later, and a revoked one drops the download.
  setTimeout(() => URL.revokeObjectURL(url), REVOKE_AFTER_MS);
}
