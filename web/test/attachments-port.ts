import { vi } from "vitest";
import type { Attachment } from "../src/lib/core/pb/todopia/sync/v1/entities_pb";
import type { IngestResult, LocalAttachment } from "../src/lib/model/attachments.svelte";
import type { AttachmentsPort, IngestExtra } from "../src/lib/widgets/editor/attachments/port";

/**
 * A fake attachments port (M5d Task 8) for the editor's browser tests: rows and local states a test
 * sets (`setRow`, `setLocal`, each notifying the watchers), `url` answering `urls`, `ingest` answering
 * `next` results in turn (by default an image or a file reference for the file, by its type), `task`
 * answering `taskId`, every other member a spy.
 */
export interface FakePort extends AttachmentsPort {
  rowsById: Map<string, Attachment>;
  locals: Map<string, LocalAttachment>;
  urls: Map<string, string>;
  /** What the next `ingest` calls answer, in order (then the default). */
  next: IngestResult[];
  on: boolean;
  quotaBytes: number;
  image: { setSize(size: "small" | "medium" | "full" | "default"): void } | null;
  /** The attachment block the editor last offered through `selectAttachment`. */
  selected: { id: string; open(): void; download(): void } | null;
  /** The open editor's task, as `task()` answers it. */
  taskId: string | undefined;
  setRow(a: Attachment): void;
  setLocal(id: string, l: LocalAttachment | undefined): void;
}

let n = 0;
/** A canonical UUIDv7-shaped id, unique per call. */
export const newId = () => `01937c1e-8b2a-7f00-9c1d-${String(++n).padStart(12, "0")}`;

export function fakePort(o: { rows?: Attachment[]; enabled?: boolean } = {}): FakePort {
  const watchers = new Map<string, Set<() => void>>();
  const ping = (id: string) => watchers.get(id)?.forEach((cb) => cb());
  const p: FakePort = {
    rowsById: new Map((o.rows ?? []).map((a) => [a.id, a])),
    locals: new Map(),
    urls: new Map(),
    next: [],
    on: o.enabled ?? true,
    quotaBytes: 1024 ** 3,
    image: null,
    selected: null,
    taskId: "task-1",
    setRow(a) {
      p.rowsById.set(a.id, a);
      ping(a.id);
    },
    setLocal(id, l) {
      if (l) p.locals.set(id, l);
      else p.locals.delete(id);
      ping(id);
    },
    enabled: () => p.on,
    row: (id) => p.rowsById.get(id),
    local: (id) => p.locals.get(id),
    rows: () => p.rowsById.values(),
    quota: () => p.quotaBytes,
    load: vi.fn(async () => true),
    watch: vi.fn((id: string, cb: () => void) => {
      const set = watchers.get(id) ?? new Set();
      watchers.set(id, set.add(cb));
      return () => void set.delete(cb);
    }),
    url: vi.fn(async (id: string, r: "o" | "p") => p.urls.get(`${id}/${r}`)),
    ingest: vi.fn((file: File, _extra?: IngestExtra): IngestResult => {
      const queued = p.next.shift();
      if (queued) return queued;
      if (file.size === 0) return { ok: false, reason: "empty" };
      const id = newId();
      const image = file.type.startsWith("image/");
      return { ok: true, id, markdown: `${image ? "!" : ""}[${file.name}](att:${id})` };
    }),
    notify: vi.fn(),
    pickFiles: vi.fn(async () => []),
    task: vi.fn(() => p.taskId),
    append: vi.fn(() => true),
    retry: vi.fn(),
    selectImage: vi.fn((i) => void (p.image = i)),
    selectAttachment: vi.fn((a) => void (p.selected = a)),
  };
  return p;
}
