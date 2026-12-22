import { timestampMs } from "@bufbuild/protobuf/wkt";
import { TaskStatus } from "../core/pb/todopia/sync/v1/entities_pb";
import type { ArchiveKey, SyncEngine, Task, TaskTag } from "../sync";
import { Signal } from "../sync/signals.svelte";
import type { IndexDoc, SearchHit } from "./index-core";
import type { FromWorker, ToWorker } from "./protocol";

/** The part of `Worker` the client uses (a fake in unit tests). */
export interface WorkerLike {
  postMessage(m: unknown): void;
  onmessage: ((e: { data: unknown }) => void) | null;
  /** The worker failed to load or threw outside a message handler. */
  onerror: ((e: unknown) => void) | null;
  /** A message could not be deserialized. */
  onmessageerror: ((e: unknown) => void) | null;
  terminate(): void;
}

/** A query: `text` (searched as M4a: prefix, fuzzy, every term) within the tasks carrying, for
 *  every group of `tags`, at least one of its tag ids (spec M4b §6.2). */
export interface SearchQuery {
  text: string;
  tags?: readonly (readonly string[])[];
}

/** How many open and done hits to return; the totals count every match whatever the limits.
 *  `total` also caps the two together, open first (a caller that shows at most that many rows in
 *  all): done hits beyond it are neither returned nor admitted (A10: a task enters the store when
 *  a search shows it). */
export interface SearchLimits {
  open: number;
  done: number;
  total?: number;
}

/** Open and done hits apart, best first (a tag-only query: newest first), with their totals. */
export interface SearchResult {
  open: readonly SearchHit[];
  done: readonly SearchHit[];
  openTotal: number;
  doneTotal: number;
}

export interface Search {
  /** Resolves after the done hits it returns are in `engine.tasks` (admitted, A31). Every call
   *  resolves (a superseded one too; callers drop stale answers by their own `seq`); empty text
   *  without tags resolves empty without asking the worker, and so does a broken index. */
  query(q: SearchQuery, limits: SearchLimits): Promise<SearchResult>;
  /** Reactive: the device archive is fully in the index: the engine's pull is complete AND the
   *  stored archive has been read into the index (so a search misses no archived task). True too
   *  once the index is broken or disposed (nothing more will load). The next `query` after it turns
   *  true is complete; an answer given earlier is not refreshed. */
  readonly archiveIndexed: boolean;
  /** Unsubscribes from the engine and terminates the worker. */
  dispose(): void;
}

/** At most `total` hits in all, open first; the totals are untouched. */
const cap = (r: SearchResult, total: number): SearchResult => {
  const open = r.open.slice(0, Math.max(0, total));
  return { ...r, open, done: r.done.slice(0, Math.max(0, total - open.length)) };
};

const empty = (): SearchResult => ({ open: [], done: [], openTotal: 0, doneTotal: 0 });

/** Documents per first-load message (one per idle callback, M4a spec §7.3) and at most this many task ids
 *  per change flush (one per frame): no main-thread task builds more than this many documents,
 *  however large a bootstrap, a delta or a backlog from a hidden tab is. */
const CHUNK = 500;

// A `Worker` is a `WorkerLike` at runtime; its `onmessage` takes a `MessageEvent`, a narrower type than the `{data}` the client reads.
const defaultSpawn = (): WorkerLike =>
  new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }) as unknown as WorkerLike;
const defaultIdle = (cb: () => void): void =>
  typeof requestIdleCallback === "function" ? void requestIdleCallback(cb, { timeout: 1000 }) : void setTimeout(cb, 0);
const defaultFrame = (cb: () => void): void =>
  typeof requestAnimationFrame === "function" ? void requestAnimationFrame(cb) : void setTimeout(cb, 16);

/**
 * The task search (spec M4a §7, R10, R11; M4b §6.4): a worker holding the index, fed from the
 * engine's change feed and from the device archive (ADR 0014). It subscribes at once and loads
 * every live task in chunks of 500 at idle (a query before the end of it waits, and the chunks come one a frame), the live tags first, then the stored archive in chunks
 * of 500 records; changes and new archive rows are collected and flushed once per animation frame,
 * the documents built then from the engine (the latest state). A store task is indexed only while
 * it exists and is not trashed (a trashed one arrives as CHANGED), with the ids of its tags: the
 * worker names them, so a tag change is one `tags` message and re-posts no task; a link change
 * re-posts its task, or, for a task the store does not hold (archived), is a `links` message.
 * A query admits its done hits the store does not hold before it resolves (A31).
 */
export function createSearch(
  engine: SyncEngine,
  o: { spawn?: () => WorkerLike; idle?: (cb: () => void) => void; frame?: (cb: () => void) => void } = {},
): Search {
  const worker = (o.spawn ?? defaultSpawn)();
  const idle = o.idle ?? defaultIdle;
  const frame = o.frame ?? defaultFrame;
  const send = (m: ToWorker) => worker.postMessage(m);

  let disposed = false;
  // The worker failed (did not load, e.g. a stale chunk after a deploy, or threw): the index is
  // considered broken, so every query answers empty at once and nothing more is built or posted.
  let broken = false;
  const stopped = () => disposed || broken;
  // The stored archive is in the index (or never will be: a bootstrap replace cleared it);
  // `archiveIndexed` adds the engine's pull to it.
  const storedLoaded = new Signal(false);
  const archPending = new Signal(false); // `onArchive` rows/links queued for the next frame flush
  const halted = new Signal(false); // broken or disposed: nothing more will load
  let seq = 0;
  const waiting = new Map<number, (r: SearchResult) => void>();
  const settleAll = () => {
    for (const resolve of waiting.values()) resolve(empty());
    waiting.clear();
  };
  worker.onmessage = (e) => {
    const m = e.data as FromWorker;
    if (m.type !== "result") return;
    waiting.get(m.seq)?.(m);
    waiting.delete(m.seq);
  };
  const fail = () => {
    if (broken || disposed) return;
    broken = true;
    halted.value = true;
    endLoad();
    console.warn("search: the index worker failed; task search is unavailable");
    settleAll();
  };
  worker.onerror = fail;
  worker.onmessageerror = fail;

  const live = (id: string) => {
    const t = engine.tasks.get(id);
    return t && !t.deletedAt ? t : undefined;
  };
  const docFrom = (t: Task, archived: boolean): IndexDoc => ({
    id: t.id,
    title: t.title,
    description: t.descriptionMd,
    // Trashed tags included: the worker names only live ones, so a restored tag matches again.
    tagIds: engine.tagsOf(t.id).map((link) => link.tagId),
    // Closed: done or won't do (Won't do 2026-11-22), the "Completed" hits.
    done: t.status === TaskStatus.DONE || t.status === TaskStatus.WONT_DO,
    completedAt: t.completedAt ? timestampMs(t.completedAt) : 0,
    archived,
  });
  const docOf = (id: string): IndexDoc | undefined => {
    const t = live(id);
    return t && docFrom(t, false);
  };
  /** An archived task's document, unless the store holds the task (its copy is the authority). */
  const archivedDoc = (t: Task): IndexDoc | undefined =>
    engine.tasks.has(t.id) || t.deletedAt ? undefined : docFrom(t, true);
  const liveTags = () => {
    const set: { id: string; name: string }[] = [];
    for (const tag of engine.tags.values()) if (!tag.deletedAt) set.push({ id: tag.id, name: tag.name });
    return set;
  };

  // A removed link is gone from `engine.taskTags` by the time its id is reported, and the id (a
  // hash of the pair) cannot be inverted: remember each link's pair, the archive's links too (a
  // delta purge of one the store never held is reported as removed, A12).
  const linkPairs = new Map<string, Pair>();
  const remember = (l: TaskTag) => linkPairs.set(l.id, { taskId: l.taskId, tagId: l.tagId });
  for (const link of engine.taskTags.values()) remember(link);

  const dirty = new Set<string>();
  const dirtyTags = new Set<string>();
  /** Link changes of tasks the store does not hold, by link id: the last state wins. */
  const dirtyLinks = new Map<string, Pair & { on: boolean }>();
  /** Archive rows from `onArchive`, waiting for the frame. */
  const archTasks = new Map<string, Task>();
  // Ids a flush posted while the first load is still running: the load skips them (it would post
  // the same state again). One id is posted once, by whichever gets to it first.
  const flushed = new Set<string>();
  let loading = true;
  /** Resolves once every live task of the first load is posted, or nothing more will be. */
  let endLoad = () => {};
  const loadEnded = new Promise<void>((resolve) => (endLoad = resolve));
  let scheduled = false;
  // The frame callback armed last: a flush run early (by `query`) leaves an armed callback behind,
  // which must then do nothing, or each early flush would start a second chain of chunks a frame.
  let armed = 0;
  const arm = () => {
    scheduled = true;
    const mine = ++armed;
    frame(() => {
      if (mine === armed) flush();
    });
  };
  const flush = () => {
    scheduled = false;
    armed++;
    if (stopped()) return;
    // Tags go first so the documents of this frame are indexed with their names (a tag is a few
    // bytes: they are not counted in the chunk).
    if (dirtyTags.size > 0) {
      const set: { id: string; name: string }[] = [];
      const remove: string[] = [];
      for (const id of dirtyTags) {
        const tag = engine.tags.get(id);
        if (tag && !tag.deletedAt) set.push({ id, name: tag.name });
        else remove.push(id);
      }
      dirtyTags.clear();
      send({ type: "tags", set, remove });
    }
    // Links are sorted out before the documents (a link whose task the store holds by now
    // re-posts that task instead) and posted after them, as the first load does.
    const on: Pair[] = [];
    const off: Pair[] = [];
    for (const l of dirtyLinks.values()) {
      if (engine.tasks.has(l.taskId)) dirty.add(l.taskId);
      else (l.on ? on : off).push({ taskId: l.taskId, tagId: l.tagId });
    }
    dirtyLinks.clear();
    const docs: IndexDoc[] = [];
    const gone: string[] = [];
    // At most CHUNK documents and removals per frame (store and archive together); the rest
    // waits for the next one.
    let room = CHUNK;
    for (const id of dirty) {
      if (room === 0) break;
      room--;
      dirty.delete(id);
      if (loading) flushed.add(id);
      const doc = docOf(id);
      if (doc) docs.push(doc);
      else gone.push(id);
    }
    if (docs.length) send({ type: "upsert", docs });
    if (gone.length) send({ type: "remove", ids: gone });
    const archived: IndexDoc[] = [];
    for (const [id, t] of archTasks) {
      if (room === 0) break;
      room--;
      archTasks.delete(id);
      const doc = archivedDoc(t);
      if (doc) archived.push(doc);
    }
    if (archived.length) send({ type: "upsert", docs: archived });
    if (on.length + off.length > 0) send({ type: "links", on, off });
    if (archTasks.size === 0 && dirtyLinks.size === 0) archPending.value = false;
    if (dirty.size + archTasks.size > 0) arm();
  };
  const schedule = () => {
    if (scheduled) return;
    arm();
  };
  const mark = (taskId: string) => {
    dirty.add(taskId);
    schedule();
  };
  const markLink = (pair: Pair, on: boolean, linkId: string) => {
    if (engine.tasks.has(pair.taskId)) mark(pair.taskId);
    else {
      dirtyLinks.set(linkId, { ...pair, on });
      schedule();
    }
  };

  /** The ids of every task and link change seen while an archive read runs (one set per read). */
  const watchers = new Set<Set<string>>();
  const offChange = engine.onChange((batch) => {
    for (const w of watchers) {
      for (const id of batch.task) w.add(id);
      for (const id of batch.task_tag) w.add(id);
    }
    for (const id of batch.task) {
      // Any change the store reports is newer than a page row still waiting for the frame (a
      // purge too: the store no longer holds the task, and the row must not bring it back).
      archTasks.delete(id);
      mark(id);
    }
    for (const id of batch.tag) {
      dirtyTags.add(id);
      schedule();
    }
    for (const id of batch.task_tag) {
      const link = engine.taskTags.get(id);
      if (link) {
        remember(link);
        markLink(link, true, id);
      } else {
        const pair = linkPairs.get(id);
        linkPairs.delete(id);
        if (pair) markLink(pair, false, id);
      }
    }
  });

  // A bootstrap replace cleared the archive (A8): its documents leave the index at once, and
  // whatever of the old archive is still on its way (rows waiting for the frame, a read of the
  // first load in flight) is dropped. The pull refills it through `onArchive` rows.
  let archiveEpoch = 0;
  const offArchive = engine.onArchive((e) => {
    if (stopped()) return;
    if (e.kind === "reset") {
      archiveEpoch++;
      storedLoaded.value = true; // the stored archive is gone: only the pull's rows are left to come
      archPending.value = false;
      archTasks.clear();
      dirtyLinks.clear();
      // The archive's links went with it; the store's stay known.
      for (const [id, pair] of linkPairs) if (!engine.taskTags.has(id) && !engine.tasks.has(pair.taskId)) linkPairs.delete(id);
      send({ type: "dropArchived" });
      return;
    }
    for (const t of e.tasks) archTasks.set(t.id, t);
    for (const l of e.links) {
      remember(l);
      dirtyLinks.set(l.id, { taskId: l.taskId, tagId: l.tagId, on: true });
    }
    if (e.tasks.length + e.links.length > 0) archPending.value = true;
    schedule();
  });

  // The stored archive, after the store: one chunk of records per idle callback, read when it
  // runs. Tasks the store holds (admitted) and links the store holds are skipped, and so is a row
  // the store reported a change of while the read ran (a purge included: the read's copy is
  // older), with the links of such a task; a read may return few or no rows and still continue
  // (`next`).
  const loadArchive = (after: ArchiveKey | undefined) => {
    if (stopped()) return;
    const epoch = archiveEpoch;
    const seen = new Set<string>();
    watchers.add(seen);
    void engine.archived(after, CHUNK).then(
      (r) => {
        watchers.delete(seen);
        if (stopped() || epoch !== archiveEpoch) return;
        const docs: IndexDoc[] = [];
        for (const t of r.tasks) {
          const doc = seen.has(t.id) ? undefined : archivedDoc(t);
          if (doc) docs.push(doc);
        }
        const on: Pair[] = [];
        for (const l of r.links) {
          if (seen.has(l.id) || seen.has(l.taskId) || engine.taskTags.has(l.id)) continue;
          remember(l);
          if (!engine.tasks.has(l.taskId)) on.push({ taskId: l.taskId, tagId: l.tagId });
        }
        if (docs.length) send({ type: "upsert", docs });
        if (on.length) send({ type: "links", on, off: [] });
        if (r.next) {
          const next = r.next;
          idle(() => loadArchive(next));
        } else storedLoaded.value = true;
      },
      () => {
        // The engine's reads never reject; a failure leaves the archive to `onArchive` rows.
        watchers.delete(seen);
        storedLoaded.value = true;
      },
    );
  };

  // First load: every live task, one chunk per idle callback; once a query waits for it, one per frame (a busy start may
  // give no idle callback for a second, and an answer over a part of the tasks said "nothing" for good). The documents are built from the
  // engine when each chunk runs, so a task changed meanwhile is posted in its latest state. An id
  // that is waiting in `dirty` or that a flush already posted is skipped (each id goes out once;
  // a bootstrap that lands after mount arrives as a change batch, not through this snapshot).
  let ids: string[] | undefined;
  let next = 0;
  let hurried = false;
  // The callback armed last: one armed at idle before a query came does nothing.
  let turn = 0;
  const armChunk = () => {
    const mine = ++turn;
    (hurried ? frame : idle)(() => {
      if (mine === turn) loadChunk();
    });
  };
  const loadChunk = () => {
    if (stopped()) return;
    if (!ids) {
      ids = [...engine.tasks.values()].filter((t) => !t.deletedAt).map((t) => t.id);
      const set = liveTags();
      if (set.length) send({ type: "tags", set, remove: [] });
    }
    const docs: IndexDoc[] = [];
    for (const id of ids.slice(next, next + CHUNK)) {
      if (dirty.has(id) || flushed.has(id)) continue;
      const doc = docOf(id);
      if (doc) docs.push(doc);
    }
    next += CHUNK;
    if (docs.length) send({ type: "upsert", docs });
    if (next < ids.length) armChunk();
    else {
      loading = false;
      flushed.clear();
      endLoad();
      idle(() => loadArchive(undefined));
    }
  };
  armChunk();

  /** The done hits the store does not hold come in before the answer is given (A31). */
  const admit = async (r: SearchResult) => {
    const missing = r.done.filter((h) => !engine.tasks.has(h.id)).map((h) => h.id);
    if (missing.length === 0) return;
    try {
      await engine.admit(missing);
    } catch {
      // The engine's reads degrade rather than reject; if one does, the answer still resolves
      // (a hit whose task is not in the store is skipped by the UI).
    }
  };

  return {
    get archiveIndexed() {
      return halted.value || (storedLoaded.value && engine.archiveComplete && !archPending.value);
    },
    async query(q, limits) {
      const tags = q.tags ?? [];
      if (stopped() || (q.text.trim() === "" && tags.length === 0)) return empty();
      if (loading) {
        if (!hurried) {
          hurried = true;
          turn++;
          loadChunk();
        }
        if (loading) await loadEnded;
        if (stopped()) return empty();
      }
      if (scheduled) flush();
      const id = ++seq;
      const r = await new Promise<SearchResult>((resolve) => {
        waiting.set(id, resolve);
        send({ type: "query", seq: id, text: q.text, tags: tags.map((g) => [...g]), open: limits.open, done: limits.done });
      });
      const shown = limits.total === undefined ? r : cap(r, limits.total);
      await admit(shown);
      return shown;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      halted.value = true;
      endLoad();
      offChange();
      offArchive();
      worker.onmessage = null;
      worker.onerror = null;
      worker.onmessageerror = null;
      worker.terminate();
      settleAll();
    },
  };
}

type Pair = { taskId: string; tagId: string };
