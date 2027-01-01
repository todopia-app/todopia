import { clone, create, toBinary } from "@bufbuild/protobuf";
import { uuidv7, uuidv7Floor, uuidv7Time } from "../core/id";
import {
  EntityKind,
  Op,
  type Attachment,
  RejectCode,
  type CalendarAccount,
  type Entitlement,
  type ExternalCalendar,
  type ExternalEvent,
  type Goal,
  type GoalCheckin,
  type LifeRecord,
  type List,
  type Tag,
  type Task,
  type TaskTag,
  type UserSettings,
} from "../core/pb/todopia/sync/v1/entities_pb";
import {
  HelloSchema,
  MutationSchema,
  PushSchema,
  type ArchivePage,
  type Delta,
  type Mutation,
  type PushResult,
  type Snapshot,
} from "../core/pb/todopia/sync/v1/sync_pb";
import { accessOf } from "./access";
import { gather } from "./archive";
import { LONG_BUCKET } from "./day-index";
import { Outbox } from "./outbox";
import { openPersistence, type ArchiveKey, type ArchiveKind, type ArchiveRow, type IfMeta, type Persistence } from "./persistence";
import { KINDS, kindOfEntity, type Entity, type Kind } from "./rebase";
import { Signal } from "./signals.svelte";
import {
  attachmentStore,
  calendarAccountStore,
  compareOrder,
  entitlementStore,
  externalCalendarStore,
  externalEventStore,
  goalCheckinStore,
  goalStore,
  lifeRecordStore,
  listStore,
  LiveRows,
  settingsStore,
  tagStore,
  taskStore,
  taskTagStore,
  type EntityStore,
} from "./store.svelte";
import { HttpStatusError, PROTOCOL_VERSION, RateLimitedError, Transport, type SyncStatus } from "./transport";

export type { ArchiveKey, SyncStatus };

/**
 * The device archive's feed (ADR 0014): rows the pull newly stored in the archive (not in the
 * store), or the archive cleared by a bootstrap replace.
 */
export type ArchiveEvent =
  | { kind: "rows"; tasks: readonly Task[]; links: readonly TaskTag[] }
  | { kind: "reset" };

export interface RejectInfo {
  mutation: Mutation;
  code: RejectCode;
  message: string;
}

/**
 * The ids whose visible state changed in one apply, per entity kind: created, removed (purged, or
 * gone from a bootstrap snapshot) or with at least one field different. A trashed row is a changed
 * row (`deletedAt` is a field), not a removed one. Every kind is present, possibly empty.
 */
export type ChangeBatch = Readonly<Record<Kind, readonly string[]>>;

export interface SyncEngineOptions {
  workspaceId: string;
  /**
   * Origin (and optional path prefix) of the server, e.g. `https://app.example.com`; empty = the
   * page's origin. Same origin only: authentication is the session cookie, which the WebSocket
   * and the fetch calls send only to the page's own origin. */
  baseUrl: string;
  /** IndexedDB factory (tests); defaults to the global `indexedDB`. */
  storage?: IDBFactory;
  /**
   * A local-only engine (ADR 0042, the live demo): `snapshot` is its confirmed state, applied at `start()` as a
   * bootstrap; the engine keeps it in memory (no IndexedDB), creates no transport (no WebSocket, no fetch, no
   * archive pull) and stays `offline`. Mutations are applied and stay pending; `storage`, `connect` and `fetch`
   * are ignored. */
  local?: { snapshot: Snapshot };
  /** WebSocket factory (tests); defaults to `new WebSocket(url)`. */
  connect?: (url: string) => WebSocket;
  fetch?: typeof fetch;
  now?: () => number;
  /** Jitter source in [0, 1) (tests). */
  random?: () => number;
  /** The server answered 401 (or closed the socket with 4401): the engine is offline and stays so until `start()` is called again. */
  onAuthError?: () => void;
  /** HTTP 403 (not a member) or 404 (unknown workspace): the engine is offline and stops retrying until `start()`. */
  onAccessError?: (e: { status: 403 | 404 }) => void;
  /** The server needs a newer client: the engine is offline and stops retrying. */
  onUpgradeRequired?: (minProtocolVersion: number) => void;
  /** Local persistence stopped being durable (IndexedDB unavailable or failing). */
  onDurabilityLost?: (err: unknown) => void;
}

export interface SyncEngine {
  /**
   * Hydrate from IndexedDB (the stores are populated when this resolves) and begin connecting.
   * It does not wait for the network. Calling it again after a 401, 403/404 or an upgrade-required
   * halt resumes connecting. An engine is single-use (one per signed-in session): `start()` after
   * `stop()` rejects; create a new engine instead.
   */
  start(): Promise<void>;
  /**
   * Apply to the visible state at once, persist, and queue for the server. Synchronous; never
   * awaits and never fails because of the network. It throws only on programmer errors, before
   * anything is applied: called before `start()` resolved, a missing
   * `clientMutId` or `id`, a duplicate `clientMutId`, an unspecified `op`, or a patch whose kind
   * contradicts `entity`. After `stop()` it is a no-op that logs a console warning (a UI racing
   * with a logout must not crash). A RESTORE or PURGE with a `trashBatchId` acts on the whole
   * batch rooted at its entity (ADR 0016): the visible state applies it to every confirmed row of
   * that batch at once (a batch PURGE is "delete forever"; without a batch id a PURGE removes its
   * row only).
   */
  mutate(m: Mutation[]): void;
  /**
   * Every list this device has received: live and trashed (`deletedAt` set; the bootstrap sends
   * the whole trash, ADR 0016), plus anything it later saw change. Selectors must filter
   * `deletedAt`. The objects are reactive `$state` proxies: never mutate them or `bind:` to them;
   * all changes go through `mutate()`.
   */
  readonly lists: ReadonlyMap<string, List>;
  /**
   * Every task this device has received: live, recently completed (the bootstrap window is 90
   * days; older ones are in the device archive), trashed (`deletedAt` set; the whole trash, ADR
   * 0016), plus anything it later saw change. Selectors must filter `deletedAt`. Same proxy rules
   * as `lists`.
   */
  readonly tasks: ReadonlyMap<string, Task>;
  /**
   * Reactive index reads, backed by the store indexes and ordered by sort key (byte order), then
   * id. They INCLUDE trashed rows (`deletedAt` set); the caller filters. Fresh array per call.
   * Tasks of a list, including subtasks (`tasksIn`); direct subtasks of a task (`childrenOf`);
   * lists under a parent list, `null` for top-level lists (`listsIn`).
   */
  tasksIn(listId: string): readonly Task[];
  childrenOf(taskId: string): readonly Task[];
  listsIn(parentId: string | null): readonly List[];
  /**
   * Every tag this device has received, INCLUDING trashed ones (`deletedAt` set; the bootstrap
   * sends the whole trash, ADR 0016). Same proxy rules as `lists`.
   */
  readonly tags: ReadonlyMap<string, Tag>;
  /**
   * Every task-tag link this device has received, including links whose task or tag is trashed
   * or absent (selectors hide those). Links are never trashed: removing one is a PURGE (ADR 0007).
   */
  readonly taskTags: ReadonlyMap<string, TaskTag>;
  /**
   * NOT reactive: the plain row of a visible link, or undefined. Links are immutable (CREATE and PURGE only, ADR 0007),
   * so a reader that tracks the link set itself (`taskTags.keys()`) reads each link's ends here, without a per-key
   * `SvelteMap` signal or a `$state` proxy (the sidebar's tag mode reads ~7 000 at its first build).
   */
  taskTagLink(id: string): TaskTag | undefined;
  /**
   * Reactive index reads of links, ordered by id; INCLUDING links to trashed (or absent) tasks
   * and tags, the caller filters. Fresh array per call. The links of a task (`tagsOf`); the
   * links of a tag (`taggedWith`).
   */
  tagsOf(taskId: string): readonly TaskTag[];
  taggedWith(tagId: string): readonly TaskTag[];
  /**
   * The goals that are not in the trash, by id (ADR 0069). Unlike `lists` and `tags`, a trashed goal is NOT here: its
   * readers are `goalRow` and `inBatch`. Same proxy rules as `lists`; `get` / `has` are reactive per key, `size` and
   * iteration read every goal.
   */
  readonly goals: ReadonlyMap<string, Goal>;
  /** Reactive: a goal's row whatever its state, trashed included (the undo's pre-image, the trash's names); undefined when absent. */
  goalRow(id: string): Goal | undefined;
  /**
   * Every check-in this device has received, INCLUDING those trashed with their goal (`deletedAt` set). A check-in is
   * never trashed on its own: a client CREATEs, UPDATEs (its value) and PURGEs one; it goes to the trash and back with
   * its goal's batch. Same proxy rules as `lists`.
   */
  readonly checkins: ReadonlyMap<string, GoalCheckin>;
  /** Reactive index read: the live check-ins of a goal (those trashed with it left out), in no particular order. Fresh array per call. */
  checkinsOf(goalId: string): readonly GoalCheckin[];
  /** Reactive index read: the live tasks linked to a goal (its steps, notes and closed ones too), by sort key. Fresh array per call. */
  stepsOf(goalId: string): readonly Task[];
  /**
   * Every settings row this device has received (the member's own, one per workspace). Same proxy
   * rules as `lists`. Settings rows are created by the server and only updated by clients.
   */
  readonly settings: ReadonlyMap<string, UserSettings>;
  /** The life pages' records by id (ADR 0096); two of one collection and key may be here (`life/book.ts` picks). */
  readonly lifeRecords: ReadonlyMap<string, LifeRecord>;
  /** Reactive. The settings row of a member, undefined until the bootstrap delivered it. */
  settingsOf(userId: string): UserSettings | undefined;
  /**
   * Reactive (M5d, ADR 0022): an attachment row by id, a local CREATE included. Attachments are
   * never trashed; the server writes every field but the client's CREATE fields.
   */
  attachment(id: string): Attachment | undefined;
  /** Reactive index read: the attachments of a task (its owner task), ordered by id. Fresh array per call. */
  attachmentsOf(taskId: string): readonly Attachment[];
  /** Reactive. Every attachment this device has received or created, in no particular order. */
  attachments(): Iterable<Attachment>;
  /**
   * True when the server has the row: it is in the confirmed state (a snapshot or a delta, also
   * from another device or tab), or this tab's CREATE of it was acknowledged and its delta is
   * still to come. False while only the local optimistic CREATE exists (sent or not), and for an
   * unknown id. Not reactive; the uploader (A20) asks it before it presigns.
   */
  isConfirmed(kind: EntityKind, id: string): boolean;
  /**
   * Reactive (per day bucket). The tasks whose schedule touches any UTC epoch day in
   * `from..to` (inclusive), plus every schedule longer than 62 days: each task once, ordered by
   * sort key then id, INCLUDING trashed rows (the caller filters). The buckets are UTC days
   * (all-day dates read as UTC, timed ranges by instant), so a caller in another zone asks for a
   * day or two more than it shows and filters exactly. Fresh array per call.
   */
  tasksInDays(from: number, to: number): readonly Task[];
  /**
   * Reactive (ADR 0045). The connected calendar accounts, by creation time then id. The server
   * writes them; a client never does. Fresh array per call.
   */
  calendarAccounts(): readonly CalendarAccount[];
  /**
   * Reactive. The external calendars of an account, or of every account when none is given, by
   * sort key then id. A client UPDATEs only their `hidden` and `color`. Fresh array per call.
   */
  externalCalendars(accountId?: string): readonly ExternalCalendar[];
  /** Reactive. An external calendar by id, a local UPDATE included. */
  externalCalendar(id: string): ExternalCalendar | undefined;
  /**
   * Reactive (per day bucket), as `tasksInDays`: the external events whose schedule touches any UTC
   * epoch day in `from..to`, plus every one longer than 62 days, each once, by id; of hidden and
   * not-loaded calendars too (the caller filters). Fresh array per call.
   */
  eventsInDays(from: number, to: number): readonly ExternalEvent[];
  /** Reactive. An external event by id. */
  externalEvent(id: string): ExternalEvent | undefined;
  /**
   * Reactive (ADR 0064). The account's entitlement rows by id: one per account, so one in a personal workspace,
   * none before the server sent it (a pre-billing server, an old cache). Written only by the server; `accessOf`
   * reads it. Fresh array per call.
   */
  entitlements(): readonly Entitlement[];
  /**
   * Reactive index read (M5b, the store's `repeat` index): every task with a repeat rule,
   * INCLUDING trashed and done rows (the caller filters, `model/repeat`'s `seriesOf`), ordered by
   * sort key then id. A reader re-runs when a rule is set or cleared, not when a task without one
   * changes. Fresh array per call.
   */
  repeatingTasks(): readonly Task[];
  /**
   * Reactive index read (the store's `scheduled` index): the tasks of a list that have an all-day or
   * a timed schedule, INCLUDING trashed and done rows (the caller filters), in the order of
   * `tasksIn`. A reader re-runs when a task of that list gains or loses a schedule, not when a
   * scheduled one moves. Fresh array per call.
   */
  scheduledIn(listId: string): readonly Task[];
  /** Reactive. */
  readonly status: SyncStatus;
  /** Reactive. False once local persistence is no longer durable. */
  readonly durable: boolean;
  /**
   * Reactive. Mutations made on this device that the server has not acknowledged yet: the
   * outbox, including a push that is in flight (a lost connection would resend it). It is the
   * changes the user would lose by signing out, because sign-out wipes the local data. A mutation
   * the server acked but whose change has not come back as a delta is not counted: it is safe on
   * the server. Not shared across tabs (each tab counts its own outbox).
   */
  readonly pending: number;
  /**
   * Reactive (ADR 0064). The outbox entries the server refused with PAYMENT_REQUIRED on this link: not rolled back,
   * still in the overlay and counted by `pending`, not sent again until the account's entitlement row arrives with
   * access or a new link opens (one resend per link). While any is held only settings mutations are sent. Not
   * persisted: after a reload the first push learns it again. `status` stays `syncing` while they wait.
   */
  readonly held: number;
  /**
   * Called once per rejected mutation, after it was rolled back. A PAYMENT_REQUIRED verdict is not a reject (it is
   * held, see `held`). Returns an unsubscribe. */
  onReject(cb: (r: RejectInfo) => void): () => void;
  /**
   * Called once per apply that changed the visible state (a local `mutate`, a delta, a push result
   * that acked or rejected, a bootstrap replace, the hydrate of `start()`) with the ids that really
   * changed, after the stores and their indexes are updated. A throwing callback is swallowed and
   * does not stop the others. A callback must not call `mutate`. Returns an unsubscribe.
   */
  onChange(cb: (batch: ChangeBatch) => void): () => void;
  /**
   * Registers a hide hook (ADR 0010): on `pagehide` and on `visibilitychange` to hidden, while the
   * engine runs, every hook is called synchronously before the flush to IndexedDB, so a mutation it
   * makes (buffered user input, e.g. the task editor's description) is in that flush. A throwing
   * hook is swallowed. Returns the function that removes it.
   */
  onHide(cb: () => void): () => void;
  /**
   * Reactive. True once a full pass of the device archive (old done tasks and their links, ADR
   * 0014) is stored for this workspace; false again after a bootstrap replace, until the pull has
   * run once more.
   */
  readonly archiveComplete: boolean;
  /**
   * The stored archive in key order (every task, then every link), at most `limit` records per
   * call; `next` (absent on the last call) continues after them. A call may return fewer rows than
   * `limit`, even none, with a `next`: loop until there is none. Rows the store also holds (by
   * admission) are included; the caller filters. Reads IndexedDB, never the network; empty after
   * `stop()`.
   */
  archived(after: ArchiveKey | undefined, limit: number): Promise<{ tasks: Task[]; links: TaskTag[]; next?: ArchiveKey }>;
  /**
   * Bring archived tasks into the store, in memory only (the next start does not load them), with
   * their archived ancestors, subtree and links, in one apply (one `onChange` batch). Ids the store
   * holds, or the archive does not, are ignored; resolves once the rows are in the store. Reads
   * IndexedDB, never the network; never a mutation, an outbox entry or an undo step.
   */
  admit(taskIds: readonly string[]): Promise<void>;
  /** Called when the pull stores new archive rows, or a bootstrap replace clears the archive. */
  onArchive(cb: (e: ArchiveEvent) => void): () => void;
  /**
   * Reactive: the trash batch ids of every trashed list, task, tag and goal the store holds (visible
   * state: a pending DELETE adds its batch, a pending batch RESTORE or PURGE removes it), each
   * once, sorted. The store holds the whole trash (ADR 0016: the bootstrap sends it). A reader
   * re-runs only when a batch appears or disappears.
   */
  trashBatches(): readonly string[];
  /**
   * Reactive index read: the visible trashed rows of one batch, each kind ordered by sort key,
   * then id. Fresh arrays per call; empty for an unknown batch. A goal's batch holds the goal and, once the server's
   * rows have arrived (the client does not cascade), its check-ins (`goalCheckins`: never a root, ordered by id).
   */
  inBatch(batch: string): {
    lists: readonly List[];
    tasks: readonly Task[];
    tags: readonly Tag[];
    goals: readonly Goal[];
    goalCheckins: readonly GoalCheckin[];
  };
  /** Close the connection, flush persistence, release IndexedDB. */
  stop(): Promise<void>;
}

// Batch limits (controller ruling 4). Per-mutation framing overhead is a tag plus a length varint.
export const MAX_PUSH_MUTATIONS = 100;
export const MAX_PUSH_BYTES = 1 << 20;
const FRAME_OVERHEAD = 64;
const MUTATION_OVERHEAD = 6;

const sizes = new WeakMap<Mutation, number>();
function encodedSize(m: Mutation): number {
  let n = sizes.get(m);
  if (n === undefined) {
    n = toBinary(MutationSchema, m).byteLength + MUTATION_OVERHEAD;
    sizes.set(m, n);
  }
  return n;
}

/** A failed archive page is retried no sooner than this, then at once on an open link or at the next open. */
export const ARCHIVE_RETRY_MS = 30_000;
/** Meta `archive:<ws>` once a full pass is stored; otherwise it holds the next page's cursor. */
const ARCHIVE_COMPLETE = "complete";

// The entity kinds this build understands, sorted. A client that does not know a kind would
// silently skip its changes, so the set is stored per workspace and a difference re-bootstraps.
const KIND_NAMES = Object.keys(KINDS) as Kind[];
const KNOWN_KINDS = [...KIND_NAMES].sort().join(",");
// What meta `kinds:<ws>` stores and compares: the kind set plus the snapshot's shape. `+trash`
// (ADR 0016): the snapshot carries every trashed row, so a device whose stored snapshot predates
// it (and so lacks the trash it did not watch being made) re-bootstraps once.
const SNAPSHOT_SHAPE = KNOWN_KINDS + "+trash";

/** The kinds whose trashed rows make a batch (`trashBatches`); a goal's check-ins are in their goal's batch. */
const TRASHABLE = ["list", "task", "tag", "goal"] as const satisfies readonly Kind[];
const EMPTY_MUTATIONS: readonly Mutation[] = [];

/**
 * A batch op (ADR 0016): a RESTORE or PURGE that names a trash batch acts on every row of that
 * batch, not only on its entity. A PURGE without a batch id is a per-row purge (the undo of a
 * create, a link removal).
 */
const isBatchOp = (m: Mutation): boolean => (m.op === Op.RESTORE || m.op === Op.PURGE) && m.trashBatchId !== "";

/** The trash batch of a confirmed row; "" for a live row or a kind without trash fields. */
function batchOf(row: Entity | undefined): string {
  const r = row as { deletedAt?: unknown; trashBatchId?: string } | undefined;
  return r?.deletedAt !== undefined ? (r.trashBatchId ?? "") : "";
}

/** The snapshot rows of one kind. */
const SNAPSHOT_ROWS: Readonly<Record<Kind, (s: Snapshot) => readonly Entity[]>> = {
  list: (s) => s.lists,
  task: (s) => s.tasks,
  tag: (s) => s.tags,
  goal: (s) => s.goals,
  goal_checkin: (s) => s.goalCheckins,
  life_record: (s) => s.lifeRecords,
  task_tag: (s) => s.taskTags,
  user_settings: (s) => s.userSettings,
  attachment: (s) => s.attachments,
  calendar_account: (s) => s.calendarAccounts,
  external_calendar: (s) => s.externalCalendars,
  external_event: (s) => s.externalEvents,
  entitlement: (s) => s.entitlements,
};

interface Acked {
  mutation: Mutation;
  syncId: bigint;
}

class Engine implements SyncEngine {
  readonly #o: SyncEngineOptions;
  readonly #lists = listStore();
  readonly #tasks = taskStore();
  readonly #tags = tagStore();
  readonly #goals = goalStore();
  readonly #liveGoals = new LiveRows(this.#goals.visible);
  readonly #goalCheckins = goalCheckinStore();
  readonly #lifeRecords = lifeRecordStore();
  readonly #taskTags = taskTagStore();
  readonly #settings = settingsStore();
  readonly #attachments = attachmentStore();
  readonly #calendarAccounts = calendarAccountStore();
  readonly #externalCalendars = externalCalendarStore();
  readonly #externalEvents = externalEventStore();
  readonly #entitlements = entitlementStore();
  readonly #stores = {
    list: this.#lists,
    task: this.#tasks,
    tag: this.#tags,
    goal: this.#goals,
    goal_checkin: this.#goalCheckins,
    life_record: this.#lifeRecords,
    task_tag: this.#taskTags,
    user_settings: this.#settings,
    attachment: this.#attachments,
    calendar_account: this.#calendarAccounts,
    external_calendar: this.#externalCalendars,
    external_event: this.#externalEvents,
    entitlement: this.#entitlements,
  } as Readonly<Record<Kind, EntityStore<Entity>>>;
  readonly #outbox = new Outbox();
  // Acked by the server but whose change has not reached the cursor yet: still part of the
  // overlay, so the entity does not flicker whichever of Ack and Delta arrives first.
  #acked: Acked[] = [];
  #cursor = 0n;
  #needsBootstrap = true;
  #clientId = "";
  #persist: Persistence | null = null;
  readonly #status: Signal<SyncStatus>;
  readonly #durable = new Signal(true);
  readonly #pending = new Signal(0);
  // Outbox entries the server refused with PAYMENT_REQUIRED (ADR 0064), by clientMutId; never persisted.
  readonly #held = new Set<string>();
  readonly #heldCount = new Signal(0);
  // Mutations whose own change (Change.client_mut_id) reached us; they no longer mask the row.
  readonly #applied = new Set<string>();
  readonly #ackedById = new Map<string, Acked>();
  // Confirmed trashed rows (any kind with trash fields: a goal's check-ins too) indexed by `trashBatchId`,
  // so batch ops touch O(batchSize) rows instead of scanning every confirmed row of the workspace.
  readonly #confirmedByBatch = new Map<string, Map<string, Kind>>();
  #link: SyncStatus; // what the transport reports; `status` refines it
  readonly #rejectCbs = new Set<(r: RejectInfo) => void>();
  readonly #changeCbs = new Set<(b: ChangeBatch) => void>();
  // Ids whose visible state changed in the apply that is running; `#emitChanges` drains it.
  readonly #changed = Object.fromEntries(KIND_NAMES.map((k) => [k, new Set<string>()])) as Record<Kind, Set<string>>;
  readonly #hideCbs = new Set<() => void>();
  #hydrating: Promise<void> | null = null;
  #hydrated = false;
  #stopped = false;
  #linkOpen = false;
  #inflight = 0;
  #pushSeq = 0;
  #linkEpoch = 0; // bumped whenever a link opens
  // Absent on a local engine (ADR 0042): every use below is reached only through a connection.
  readonly #transport: Transport | undefined;

  // ---- the device archive (ADR 0014; spec §5.4–§5.7) ----
  #archiveCursor: string | undefined; // the next page's cursor; undefined: from the start
  // Meta `archiveGen:<ws>` as this tab knows it ("" none): every archive write of the pull is conditioned
  // on it, so a pass started before another tab's bootstrap replace stores nothing after it.
  #archiveGen = "";
  #archiveReset = false; // this pass already restarted after a 400 (at most once per pass)
  readonly #archiveComplete = new Signal(false);
  #archiveEpoch = 0; // bumped by every snapshot apply: an answer from before it is dropped
  #archiveRunning = -1; // the epoch of the running pull, -1 when none runs
  #archiveArmed = false; // the link reported `synced` since the start or the last reset
  #archiveTimer: ReturnType<typeof setTimeout> | undefined; // a retry, or a 429's wait
  #archiveWake: (() => void) | null = null; // ends a 429's wait early (stop, reset)
  #archiveRetryAt = 0; // after a failed page, no request before this (`now()` clock)
  // Rows in `confirmed` by admission only (memory, not in `entities`): tasks and links.
  readonly #admitted = new Set<string>();
  // Tasks a delta asked to promote whose promotion is not written yet. Meta `promote:<ws>` mirrors it: queued in the
  // delta's persistence batch and again in the promotion's, so a reload in between (a promotion is a second batch, after
  // its archive reads) resumes it at the next start instead of leaving the task's archived links and subtasks behind.
  readonly #promoting = new Set<string>();
  #localApplied = false;
  readonly #archiveCbs = new Set<(e: ArchiveEvent) => void>();
  // One set per archive read in progress: the ids deltas touched meanwhile, whose archive copy
  // is then stale (the delta's row, or its purge, wins).
  readonly #watchers = new Set<Set<string>>();

  constructor(opts: SyncEngineOptions) {
    this.#o = opts;
    // Until the transport has looked, "offline" would be a guess (the bar said so on every reload); a local engine is it.
    this.#link = opts.local ? "offline" : "connecting";
    this.#status = new Signal<SyncStatus>(this.#link);
    this.#transport = opts.local ? undefined : new Transport(
      {
        baseUrl: opts.baseUrl,
        workspaceId: opts.workspaceId,
        connect: opts.connect ?? ((url) => new WebSocket(url)),
        fetch: opts.fetch ?? ((...a) => globalThis.fetch(...a)),
        now: opts.now ?? (() => Date.now()),
        random: opts.random ?? Math.random,
      },
      {
        prepare: () => this.#prepare(),
        hello: () =>
          create(HelloSchema, {
            protocolVersion: PROTOCOL_VERSION,
            clientId: this.#clientId,
            subscriptions: [{ workspaceId: opts.workspaceId, since: this.#cursor }],
          }),
        cursor: () => this.#cursor,
        status: (s) => {
          this.#link = s;
          this.#refreshStatus();
          // The archive pull starts after the first catch-up (live data first), and again after
          // the first catch-up that follows a bootstrap replace.
          if (s === "synced" && !this.#archiveArmed) {
            this.#archiveArmed = true;
            this.#maybePull();
          }
        },
        open: () => {
          // The HTTP fallback calls open() before every poll of one session: that is not a new link.
          const fresh = !this.#linkOpen;
          this.#linkOpen = true;
          this.#linkEpoch++;
          // A new link resends the held entries once: a stale row could say "can edit"; the server decides again.
          if (fresh) this.#clearHeld();
          this.#pump();
          this.#maybePull(); // a failed page is retried at the next open
        },
        // `#inflight` stays until the push promise settles: the transport rejects it when the
        // link goes away, so a new link never overlaps an old push.
        close: () => {
          this.#linkOpen = false;
        },
        delta: (d) => this.#onDelta(d),
        reset: () => {
          this.#needsBootstrap = true;
        },
        upgradeRequired: (min) => this.#callback(() => opts.onUpgradeRequired?.(min)),
        authError: () => this.#callback(() => opts.onAuthError?.()),
        accessError: (status) => this.#callback(() => opts.onAccessError?.({ status })),
      },
    );
  }

  get lists(): ReadonlyMap<string, List> {
    return this.#lists.visible;
  }
  get tasks(): ReadonlyMap<string, Task> {
    return this.#tasks.visible;
  }
  tasksIn(listId: string): readonly Task[] {
    return this.#tasks.in("list", listId);
  }
  childrenOf(taskId: string): readonly Task[] {
    return this.#tasks.in("parent", taskId);
  }
  listsIn(parentId: string | null): readonly List[] {
    return this.#lists.in("parent", parentId ?? "");
  }
  get tags(): ReadonlyMap<string, Tag> {
    return this.#tags.visible;
  }
  get taskTags(): ReadonlyMap<string, TaskTag> {
    return this.#taskTags.visible;
  }
  taskTagLink(id: string): TaskTag | undefined {
    return this.#taskTags.peek(id);
  }
  tagsOf(taskId: string): readonly TaskTag[] {
    return this.#taskTags.in("task", taskId);
  }
  taggedWith(tagId: string): readonly TaskTag[] {
    return this.#taskTags.in("tag", tagId);
  }
  get goals(): ReadonlyMap<string, Goal> {
    return this.#liveGoals;
  }
  goalRow(id: string): Goal | undefined {
    return this.#goals.visible.get(id);
  }
  get checkins(): ReadonlyMap<string, GoalCheckin> {
    return this.#goalCheckins.visible;
  }
  checkinsOf(goalId: string): readonly GoalCheckin[] {
    return this.#goalCheckins.in("goal", goalId).filter((c) => c.deletedAt === undefined);
  }
  stepsOf(goalId: string): readonly Task[] {
    return this.#tasks.in("goal", goalId).filter((t) => t.deletedAt === undefined);
  }
  get lifeRecords(): ReadonlyMap<string, LifeRecord> {
    return this.#lifeRecords.visible;
  }
  get settings(): ReadonlyMap<string, UserSettings> {
    return this.#settings.visible;
  }
  settingsOf(userId: string): UserSettings | undefined {
    return this.#settings.in("user", userId)[0];
  }
  attachment(id: string): Attachment | undefined {
    return this.#attachments.visible.get(id);
  }
  attachmentsOf(taskId: string): readonly Attachment[] {
    return this.#attachments.in("task", taskId);
  }
  attachments(): Iterable<Attachment> {
    return this.#attachments.visible.values();
  }
  isConfirmed(kind: EntityKind, id: string): boolean {
    const name = kindOfEntity(kind);
    if (name === undefined) return false;
    if (this.#store(name).confirmed.has(id)) return true;
    // Acknowledged, its change (the confirmed row) still on its way: the server has it.
    return this.#acked.some((a) => a.mutation.op === Op.CREATE && a.mutation.entity === kind && a.mutation.id === id);
  }
  tasksInDays(from: number, to: number): readonly Task[] {
    const keys: string[] = [LONG_BUCKET];
    for (let d = from; d <= to; d++) keys.push(String(d));
    return this.#tasks.inAny("day", keys);
  }
  calendarAccounts(): readonly CalendarAccount[] {
    const created = (a: CalendarAccount) => (a.createdAt === undefined ? 0n : a.createdAt.seconds * 1_000_000_000n + BigInt(a.createdAt.nanos));
    return [...this.#calendarAccounts.visible.values()].sort((a, b) => {
      const ca = created(a);
      const cb = created(b);
      return ca !== cb ? (ca < cb ? -1 : 1) : compareOrder(a, b);
    });
  }
  externalCalendars(accountId?: string): readonly ExternalCalendar[] {
    if (accountId !== undefined) return this.#externalCalendars.in("account", accountId);
    return [...this.#externalCalendars.visible.values()].sort(compareOrder);
  }
  externalCalendar(id: string): ExternalCalendar | undefined {
    return this.#externalCalendars.visible.get(id);
  }
  eventsInDays(from: number, to: number): readonly ExternalEvent[] {
    const keys: string[] = [LONG_BUCKET];
    for (let d = from; d <= to; d++) keys.push(String(d));
    return this.#externalEvents.inAny("day", keys);
  }
  externalEvent(id: string): ExternalEvent | undefined {
    return this.#externalEvents.visible.get(id);
  }
  entitlements(): readonly Entitlement[] {
    return [...this.#entitlements.visible.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }
  repeatingTasks(): readonly Task[] {
    return this.#tasks.in("repeat", "1");
  }
  scheduledIn(listId: string): readonly Task[] {
    return this.#tasks.in("scheduled", listId);
  }
  get status(): SyncStatus {
    return this.#status.value;
  }
  get durable(): boolean {
    return this.#durable.value;
  }
  get pending(): number {
    return this.#pending.value;
  }
  get held(): number {
    return this.#heldCount.value;
  }
  get archiveComplete(): boolean {
    return this.#archiveComplete.value;
  }
  trashBatches(): readonly string[] {
    const all = new Set<string>();
    for (const kind of TRASHABLE) for (const b of this.#store(kind).keysOf("batch")) all.add(b);
    return [...all].sort();
  }
  inBatch(batch: string): ReturnType<SyncEngine["inBatch"]> {
    return {
      lists: this.#lists.in("batch", batch),
      tasks: this.#tasks.in("batch", batch),
      tags: this.#tags.in("batch", batch),
      goals: this.#goals.in("batch", batch),
      goalCheckins: this.#goalCheckins.in("batch", batch),
    };
  }

  onReject(cb: (r: RejectInfo) => void): () => void {
    this.#rejectCbs.add(cb);
    return () => void this.#rejectCbs.delete(cb);
  }

  onChange(cb: (b: ChangeBatch) => void): () => void {
    this.#changeCbs.add(cb);
    return () => void this.#changeCbs.delete(cb);
  }

  onHide(cb: () => void): () => void {
    this.#hideCbs.add(cb);
    return () => void this.#hideCbs.delete(cb);
  }

  onArchive(cb: (e: ArchiveEvent) => void): () => void {
    this.#archiveCbs.add(cb);
    return () => void this.#archiveCbs.delete(cb);
  }

  async start(): Promise<void> {
    if (this.#stopped) throw new Error("SyncEngine is stopped; create a new one");
    this.#hydrating ??= this.#hydrate();
    await this.#hydrating;
    if (this.#stopped) throw new Error("SyncEngine was stopped during start");
    this.#listenForHide();
    const local = this.#o.local;
    if (!local) this.#transport!.start();
    else if (!this.#localApplied) {
      // The seed is the local engine's bootstrap: the confirmed state, never a mutation (ADR 0042).
      this.#localApplied = true;
      this.#applySnapshot(local.snapshot);
      // Nothing is older than the snapshot: no archive to pull, so readers (the search's "still loading") see it whole.
      this.#archiveComplete.value = true;
    }
  }

  async stop(): Promise<void> {
    if (this.#stopped) return;
    this.#stopped = true;
    this.#clearArchiveTimer();
    this.#unlistenForHide();
    this.#status.value = "offline";
    await this.#transport?.stop();
    this.#linkOpen = false;
    try {
      await this.#hydrating;
    } catch {
      // start() failed; nothing to close
    }
    await this.#persist?.close();
  }

  // The page may be frozen or killed right after it is hidden (mobile browsers), or unloaded at
  // once (a reload), so buffered writes are written at once instead of waiting for the next
  // frame/timer: the outbox synchronously inside this handler, the rest through the guarded flush
  // (`flushOnHide`, ADR 0010 amendment). The hide hooks run first, so what they mutate is in it
  // (ADR 0010: listener order at a window target is registration order, so a hook cannot be a
  // listener of its own).
  #hideListening = false;
  #hide(): void {
    for (const cb of this.#hideCbs) this.#callback(cb);
    this.#persist?.flushOnHide();
  }
  readonly #onPageHide = () => this.#hide();
  readonly #onVisibility = () => {
    if ((globalThis as { document?: { visibilityState?: string } }).document?.visibilityState === "hidden") {
      this.#hide();
    }
  };

  #listenForHide(): void {
    if (this.#hideListening) return;
    this.#hideListening = true;
    if (typeof globalThis.addEventListener === "function") {
      globalThis.addEventListener("pagehide", this.#onPageHide);
    }
    (globalThis as { document?: EventTarget }).document?.addEventListener?.("visibilitychange", this.#onVisibility);
  }

  #unlistenForHide(): void {
    if (!this.#hideListening) return;
    this.#hideListening = false;
    if (typeof globalThis.removeEventListener === "function") {
      globalThis.removeEventListener("pagehide", this.#onPageHide);
    }
    (globalThis as { document?: EventTarget }).document?.removeEventListener?.("visibilitychange", this.#onVisibility);
  }

  mutate(ms: Mutation[]): void {
    if (this.#stopped) {
      console.warn("SyncEngine.mutate() called after stop(): ignored");
      return;
    }
    if (!this.#hydrated) throw new Error("mutate() requires a started engine (await start())");
    const seen = new Set<string>();
    for (const m of ms) {
      if (!m.clientMutId) throw new Error("mutation without clientMutId");
      if (!m.id) throw new Error("mutation without entity id");
      if (m.op === Op.UNSPECIFIED) throw new Error("mutation without op");
      const kind = kindOfEntity(m.entity);
      if (kind === undefined) throw new Error("mutation without entity kind");
      if (m.patch.case !== undefined && m.patch.case !== KINDS[kind].arm) {
        throw new Error("mutation patch does not match entity kind");
      }
      if (seen.has(m.clientMutId) || this.#outbox.has(m.clientMutId)) {
        throw new Error(`duplicate clientMutId ${m.clientMutId}`);
      }
      seen.add(m.clientMutId);
    }
    const added: Mutation[] = [];
    for (const input of ms) {
      const m = clone(MutationSchema, input); // the engine owns its copy
      this.#outbox.enqueue(m);
      this.#persist!.queue({ type: "putOutbox", mutation: m, workspaceId: this.#o.workspaceId });
      added.push(m);
    }
    for (const [id, kind] of this.#touched(added)) this.#recompute(kind, id);
    this.#refreshStatus();
    this.#emitChanges();
    this.#pump();
  }

  // ---- helpers ----

  /**
   * `synced` = connected AND caught up AND nothing left to deliver (the outbox entries `#nextBatch` would send,
   * acked-awaiting-delta and in-flight push all empty). Otherwise `syncing` while connected. Held entries, and the
   * data waiting behind them, are no work on this link (Android's `sendableCount`).
   */
  #refreshStatus(): void {
    this.#syncPending();
    if (this.#stopped) return;
    let s = this.#link;
    const sendable = this.#held.size === 0 ? this.#outbox.size : this.#outbox.all().filter((m) => this.#sendable(m)).length;
    if (s === "synced" && (sendable > 0 || this.#acked.length > 0 || this.#inflight !== 0)) {
      s = "syncing";
    }
    if (this.#status.value !== s) this.#status.value = s;
  }

  /** Mirror the outbox length; called wherever the outbox shrinks before callbacks run, and by `#refreshStatus`. */
  #syncPending(): void {
    if (this.#pending.value !== this.#outbox.size) this.#pending.value = this.#outbox.size;
  }

  #store(kind: Kind): EntityStore<Entity> {
    return this.#stores[kind];
  }

  /** Forget every held mark (the entries stay in the outbox, in order); the caller pumps. */
  #clearHeld(): void {
    if (this.#held.size === 0) return;
    this.#held.clear();
    this.#heldCount.value = 0;
  }

  /**
   * An apply carried the account's entitlement row (ADR 0064): when it now allows editing (the client's clock), the
   * held entries are sent again, in order. Only on the row's arrival, so a missing or stale row that reads as "can
   * edit" does not resend on every unrelated delta.
   */
  #releaseHeldIfAccess(): void {
    if (this.#held.size === 0) return;
    const row = this.#entitlements.visible.values().next().value;
    if (row === undefined || !accessOf(row, (this.#o.now ?? Date.now)()).canEdit) return;
    this.#clearHeld();
    this.#pump();
  }

  /** Update a store's `confirmed` row and keep `#confirmedByBatch` in sync for trashable kinds. */
  #setConfirmed(kind: Kind, row: Entity | null, id: string): void {
    const store = this.#store(kind);
    const oldBatch = batchOf(store.confirmed.get(id));
    const newBatch = row ? batchOf(row) : "";
    if (oldBatch !== newBatch) {
      if (oldBatch) {
        const m = this.#confirmedByBatch.get(oldBatch);
        if (m) {
          m.delete(id);
          if (m.size === 0) this.#confirmedByBatch.delete(oldBatch);
        }
      }
      if (newBatch) {
        let m = this.#confirmedByBatch.get(newBatch);
        if (!m) this.#confirmedByBatch.set(newBatch, (m = new Map()));
        m.set(id, kind);
      }
    }
    store.applyConfirmed(row, id);
  }

  /**
   * Pending mutations of one entity in apply order: acked-awaiting-delta first, then the outbox.
   * A batch op whose batch is the confirmed row's (ADR 0016) is among them, in its place.
   */
  #overlay(kind: Kind, id: string): readonly Mutation[] {
    if (this.#acked.length === 0 && this.#outbox.size === 0) return EMPTY_MUTATIONS;
    const batch = batchOf(this.#store(kind).confirmed.get(id));
    let out: Mutation[] | undefined;
    if (this.#acked.length > 0) {
      for (const a of this.#acked) {
        const m = a.mutation;
        if (m.id === id || (batch !== "" && m.trashBatchId === batch && isBatchOp(m))) {
          (out ??= []).push(m);
        }
      }
    }
    const pending = this.#outbox.pendingForWithBatch(id, batch);
    if (pending.length > 0) {
      if (this.#applied.size === 0 && out === undefined) return pending;
      for (const m of pending) if (!this.#applied.has(m.clientMutId)) (out ??= []).push(m);
    }
    return out ?? EMPTY_MUTATIONS;
  }

  #recompute(kind: Kind, id: string): void {
    if (this.#store(kind).recompute(id, this.#overlay(kind, id))) this.#changed[kind].add(id);
  }

  /**
   * The entities whose overlay the mutations change, added to `into`: each one's entity and, for
   * the batch ops among them, every confirmed row of their batches via `#confirmedByBatch` (O(batch)).
   */
  #touched(ms: readonly Mutation[], into = new Map<string, Kind>()): Map<string, Kind> {
    let batches: Set<string> | undefined;
    for (const m of ms) {
      into.set(m.id, kindOfEntity(m.entity)!);
      if (isBatchOp(m)) (batches ??= new Set()).add(m.trashBatchId);
    }
    if (batches === undefined) return into;
    for (const batch of batches) {
      const members = this.#confirmedByBatch.get(batch);
      if (members) for (const [id, kind] of members) into.set(id, kind);
    }
    return into;
  }

  /** Report the ids collected by the apply that just finished: one batch, none when nothing changed. */
  #emitChanges(): void {
    const c = this.#changed;
    if (KIND_NAMES.every((k) => c[k].size === 0)) return;
    if (this.#changeCbs.size === 0) {
      for (const set of Object.values(c)) set.clear();
      return;
    }
    const batch = Object.fromEntries(KIND_NAMES.map((k) => [k, [...c[k]]])) as Record<Kind, string[]>;
    for (const set of Object.values(c)) set.clear();
    for (const cb of this.#changeCbs) this.#callback(() => cb(batch));
  }

  /**
   * Pending mutations grouped by entity, for recomputing many entities at once. A batch op is in
   * the list of its entity and of every confirmed row of its batch via `#confirmedByBatch`.
   */
  #overlays(): Map<string, Mutation[]> {
    const by = new Map<string, Mutation[]>();
    if (this.#acked.length === 0 && this.#outbox.size === 0) return by;
    const pending: Mutation[] = this.#acked.map((a) => a.mutation);
    for (const m of this.#outbox.all()) if (!this.#applied.has(m.clientMutId)) pending.push(m);
    const add = (id: string, m: Mutation) => {
      const l = by.get(id);
      if (l) l.push(m);
      else by.set(id, [m]);
    };
    for (const m of pending) {
      add(m.id, m);
      if (isBatchOp(m)) {
        const members = this.#confirmedByBatch.get(m.trashBatchId);
        if (members) for (const id of members.keys()) if (id !== m.id) add(id, m);
      }
    }
    return by;
  }

  #callback(fn: () => void): void {
    try {
      fn();
    } catch {
      // a faulty callback must not break the engine
    }
  }

  #setCursor(c: bigint): void {
    this.#cursor = c;
    this.#persist!.queue({
      type: "putMeta",
      key: `cursor:${this.#o.workspaceId}`,
      value: c,
      monotonic: true,
    });
  }

  /** Drop acked mutations the cursor has reached; returns the entities whose overlay changed. */
  #pruneAcked(): Map<string, Kind> {
    const dropped: Mutation[] = [];
    this.#acked = this.#acked.filter((a) => {
      if (a.syncId > this.#cursor) return true;
      this.#ackedById.delete(a.mutation.clientMutId);
      dropped.push(a.mutation);
      return false;
    });
    return this.#touched(dropped);
  }

  // ---- start ----

  async #hydrate(): Promise<void> {
    const o = this.#o;
    const persist = await openPersistence(o.local ? null : o.storage, {
      onDurabilityLost: (err) => {
        this.#durable.value = false;
        this.#callback(() => o.onDurabilityLost?.(err));
      },
    });
    this.#persist = persist;
    this.#durable.value = persist.durable;
    const loaded = await persist.load(o.workspaceId);
    if (this.#stopped) return;

    const cid = loaded.meta.get("client_id");
    if (typeof cid === "string" && cid !== "") this.#clientId = cid;
    else {
      this.#clientId = uuidv7();
      persist.queue({ type: "putMeta", key: "client_id", value: this.#clientId });
    }
    const cur = loaded.meta.get(`cursor:${o.workspaceId}`);
    if (typeof cur === "bigint") {
      this.#cursor = cur;
      // Cursor but a different (or no) known-kind set: changes of kinds this client did not
      // understand were skipped, so a delta catch-up cannot be trusted. Re-bootstrap.
      this.#needsBootstrap = loaded.meta.get(`kinds:${o.workspaceId}`) !== SNAPSHOT_SHAPE;
    }
    // The pull state only: the archive itself is never read at start (ADR 0014).
    const gen = loaded.meta.get(`archiveGen:${o.workspaceId}`);
    if (typeof gen === "string") this.#archiveGen = gen;
    const archive = loaded.meta.get(`archive:${o.workspaceId}`);
    if (archive === ARCHIVE_COMPLETE) this.#archiveComplete.value = true;
    else if (typeof archive === "string" && archive !== "") this.#archiveCursor = archive;
    const promoting = loaded.meta.get(`promote:${o.workspaceId}`);
    if (typeof promoting === "string") for (const id of promoting.split(" ")) if (id !== "") this.#promoting.add(id);

    for (const { kind, row } of loaded.entities) {
      if (row.workspaceId !== o.workspaceId) continue; // the database may hold other workspaces
      this.#setConfirmed(kind, row, row.id);
    }
    this.#outbox.restore(loaded.outbox);
    let newest = -1;
    for (const m of loaded.outbox) newest = Math.max(newest, uuidv7Time(m.clientMutId) ?? -1);
    // A clock that went backwards across the reload must not order new mutations before these.
    if (newest >= 0) uuidv7Floor(newest);

    this.#recomputeAll(new Map(), this.#overlays());
    this.#hydrated = true;
    this.#refreshStatus();
    this.#emitChanges();
    // A promotion the last session did not write (a reload after its delta's batch): its task is in `entities` now.
    if (this.#promoting.size > 0) void this.#promote([...this.#promoting]);
  }

  /** Recompute every entity that is confirmed, was visible (`extra`), or has pending mutations. */
  #recomputeAll(extra: Map<string, Kind>, overlays: Map<string, Mutation[]>): void {
    for (const [id, kind] of extra) {
      if (this.#store(kind).recompute(id, overlays.get(id) ?? EMPTY_MUTATIONS)) this.#changed[kind].add(id);
    }
    for (const kind of KIND_NAMES) {
      const store = this.#store(kind);
      const changed = this.#changed[kind];
      for (const id of store.confirmed.keys()) {
        if (extra.size > 0 && extra.has(id)) continue;
        if (store.recompute(id, overlays.get(id) ?? EMPTY_MUTATIONS)) changed.add(id);
      }
    }
    for (const [id, list] of overlays) {
      const first = list[0]!;
      if (first.id !== id || extra.has(id)) continue;
      const kind = kindOfEntity(first.entity)!;
      const store = this.#store(kind);
      if (!store.confirmed.has(id) && store.recompute(id, list)) this.#changed[kind].add(id);
    }
  }

  // ---- server -> client ----

  async #prepare(): Promise<void> {
    if (!this.#needsBootstrap) return;
    const snap = await this.#transport!.bootstrap();
    if (this.#stopped) return;
    this.#applySnapshot(snap);
  }

  /**
   * Replace the confirmed state wholesale; the outbox is kept and re-applied on top. Persistence
   * is replaced in one transaction that bypasses the rev/cursor guards (a reset may legitimately
   * move the cursor backwards, e.g. after a server restore).
   */
  #applySnapshot(s: Snapshot): void {
    const before = new Map<string, Kind>();
    const rows: { kind: Kind; row: Entity }[] = [];
    for (const kind of KIND_NAMES) {
      const store = this.#store(kind);
      const incoming = SNAPSHOT_ROWS[kind](s);
      if (store.confirmed.size > 0) {
        const next = new Set(incoming.map((r) => r.id));
        for (const id of store.confirmed.keys()) {
          before.set(id, kind);
          if (!next.has(id)) this.#setConfirmed(kind, null, id);
        }
      }
      for (const row of incoming) {
        this.#setConfirmed(kind, row, row.id);
        rows.push({ kind, row });
      }
    }
    this.#archiveGen = uuidv7();
    void this.#persist!.replaceWorkspace(this.#o.workspaceId, rows, s.syncId, this.#archiveGen);
    // After the replace is queued, never before: a crash in between re-bootstraps once more.
    this.#persist!.queue({ type: "putMeta", key: `kinds:${this.#o.workspaceId}`, value: SNAPSHOT_SHAPE });
    this.#cursor = s.syncId;
    this.#needsBootstrap = false;
    // The replace cleared the workspace's archive and its pull state (A8): admitted rows not in
    // the snapshot left `confirmed` above; the pull starts over after the next catch-up.
    this.#admitted.clear();
    // A promotion still reading is dropped (the epoch below); the snapshot holds every link of every task it holds.
    if (this.#promoting.size > 0) {
      this.#promoting.clear();
      this.#queuePromoting();
    }
    this.#archiveEpoch++;
    this.#archiveReset = false;
    this.#archiveCursor = undefined;
    this.#archiveComplete.value = false;
    this.#archiveArmed = false;
    this.#archiveRetryAt = 0;
    this.#clearArchiveTimer();
    this.#pruneAcked();
    this.#recomputeAll(before, this.#overlays());
    this.#refreshStatus();
    this.#emitChanges();
    this.#emitArchive({ kind: "reset" });
    if (s.entitlements.length > 0) this.#releaseHeldIfAccess();
  }

  #onDelta(d: Delta): void {
    if (d.workspaceId !== this.#o.workspaceId) return;
    if (d.toSyncId <= this.#cursor) return; // duplicate or stale
    if (d.fromSyncId > this.#cursor) {
      // A gap would lose changes. The server never produces one; re-sync from the cursor.
      this.#transport?.restart();
      return;
    }
    const persist = this.#persist!;
    const floor = this.#cursor;
    const touched = new Map<string, Kind>();
    // Promotion (A11): tasks this delta changed that the store did not hold, or held only by
    // admission; and tasks held by admission whose links changed.
    const promote = new Set<string>();
    const linkTasks = new Set<string>();
    const purgedTasks = new Set<string>();
    const unmasked: Mutation[] = [];
    let entitlementArrived = false;
    for (const ch of d.changes) {
      if (ch.syncId <= floor) continue;
      const kind = kindOfEntity(ch.entity);
      if (kind === undefined) continue;
      // A row of another kind than the change names is malformed; skipped like an unknown kind.
      if (ch.row.case !== undefined && ch.row.case !== KINDS[kind].arm) continue;
      // The arm is the kind's (checked above), so the row is an Entity of a kind this build knows.
      const row = ch.row.case === undefined ? null : ch.row.value;
      const store = this.#store(kind);
      const held = store.confirmed.has(ch.entityId);
      if (kind === "entitlement" && row !== null) entitlementArrived = true;
      // From now on the row is the delta's (written to `entities`, or purged), not an admitted one.
      const admitted = this.#admitted.delete(ch.entityId);
      for (const w of this.#watchers) w.add(ch.entityId);
      if (kind === "task") {
        if (row === null) purgedTasks.add(ch.entityId);
        else if (ch.op !== Op.CREATE && (!held || admitted)) promote.add(ch.entityId);
      } else if (kind === "task_tag") {
        const taskId = ((row ?? store.confirmed.get(ch.entityId)) as TaskTag | undefined)?.taskId;
        if (taskId) linkTasks.add(taskId);
      }
      // A12: a purge of a row the store never held (an archived link) is reported as removed, so
      // a consumer that knows it from the archive (the search index) drops it.
      if (row === null && !held) this.#changed[kind].add(ch.entityId);
      this.#setConfirmed(kind, row, ch.entityId);
      if (row === null) persist.queue({
          type: "delEntity",
          kind,
          id: ch.entityId,
          rev: ch.syncId,
          workspaceId: this.#o.workspaceId,
        });
      else persist.queue({ type: "putEntity", kind, row, rev: ch.syncId });
      touched.set(ch.entityId, kind);
      // The author's own change: its mutation no longer needs to mask the row (the server may
      // have normalized it); it stays in the outbox only until its Ack.
      if (ch.clientMutId !== "") {
        const acked = this.#ackedById.get(ch.clientMutId);
        const pending = this.#outbox.get(ch.clientMutId);
        // An acked batch op keeps masking until the cursor reaches its ack (`#pruneAcked`): the
        // ack's sync_id is the batch's last change, so a catch-up page that splits the batch never
        // shows its later rows in their old state. A batch op not acked yet unmasks with its root's
        // change (its other rows normally arrive in the same apply: the server writes the batch in
        // one transaction; a split page is the residual).
        if (acked && ch.entityId === acked.mutation.id && !isBatchOp(acked.mutation)) {
          this.#ackedById.delete(ch.clientMutId);
          this.#acked = this.#acked.filter((a) => a !== acked);
          unmasked.push(acked.mutation);
        } else if (!acked && pending && ch.entityId === pending.id && !this.#applied.has(ch.clientMutId)) {
          this.#applied.add(ch.clientMutId);
          unmasked.push(pending);
        }
      }
    }
    this.#setCursor(d.toSyncId);
    // After the changes are applied: a batch's members are its confirmed rows as they are now (a
    // row that left the batch in this delta is in `touched` already).
    this.#touched(unmasked, touched);
    for (const [id, kind] of this.#pruneAcked()) touched.set(id, kind);
    for (const [id, kind] of touched) this.#recompute(kind, id);
    this.#refreshStatus();
    this.#emitChanges();
    // A link change of a task held by admission only, or not at all (an archived task tagged
    // elsewhere): the task and its archived rows join `entities` with the link.
    for (const id of linkTasks) if (this.#admitted.has(id) || !this.#tasks.confirmed.has(id)) promote.add(id);
    let marked = false;
    for (const id of purgedTasks) {
      promote.delete(id);
      if (this.#promoting.delete(id)) marked = true;
    }
    for (const id of promote) {
      this.#promoting.add(id);
      marked = true;
    }
    // In this delta's persistence batch: its rows, its cursor and the promotions it starts land together.
    if (marked) this.#queuePromoting();
    if (promote.size > 0) void this.#promote([...promote]);
    if (entitlementArrived) this.#releaseHeldIfAccess();
  }

  // ---- the device archive (ADR 0014) ----

  async archived(
    after: ArchiveKey | undefined,
    limit: number,
  ): Promise<{ tasks: Task[]; links: TaskTag[]; next?: ArchiveKey }> {
    await this.#hydrating?.catch(() => undefined);
    const persist = this.#persist;
    if (persist === null || this.#stopped) return { tasks: [], links: [] };
    const r = await persist.readArchive(this.#o.workspaceId, after, limit);
    const tasks: Task[] = [];
    const links: TaskTag[] = [];
    for (const x of r.rows) {
      if (x.kind === "task") tasks.push(x.row as Task);
      else links.push(x.row as TaskTag);
    }
    return r.next ? { tasks, links, next: r.next } : { tasks, links };
  }

  async admit(taskIds: readonly string[]): Promise<void> {
    if (this.#stopped || !this.#hydrated) return;
    const want = [...new Set(taskIds)].filter((id) => !this.#tasks.confirmed.has(id));
    if (want.length === 0) return; // no IndexedDB read
    await this.#bringIn(want, false, (kind, id) => this.#store(kind).confirmed.has(id));
  }

  /**
   * Promotion (A11): the tasks' archived ancestors, subtree and links (and rows held only by
   * admission) move into `entities`, so a changed old task stays whole across reloads.
   */
  async #promote(ids: readonly string[]): Promise<void> {
    await this.#bringIn(
      ids,
      true,
      (kind, id) => this.#store(kind).confirmed.has(id) && !this.#admitted.has(id),
      (id) => this.#tasks.confirmed.get(id)?.parentTaskId || undefined,
      () => {
        // In the promotion's persistence batch (queued right after its rows): these are written.
        let marked = false;
        for (const id of ids) if (this.#promoting.delete(id)) marked = true;
        if (marked) this.#queuePromoting();
      },
    );
  }

  /** Meta `promote:<ws>` = the promotions not written yet (see `#promoting`), space-separated. */
  #queuePromoting(): void {
    this.#persist!.queue({ type: "putMeta", key: `promote:${this.#o.workspaceId}`, value: [...this.#promoting].join(" ") });
  }

  /**
   * Admission (`persist` false) and promotion (`persist` true): gather from the archive, then,
   * unless a bootstrap replace happened meanwhile, apply in one go. A row a delta touched while
   * the archive was read, or `held` by then, keeps the store's copy. `applied` runs right after
   * the apply, so what it queues lands in the same persistence batch as the rows.
   */
  async #bringIn(
    ids: readonly string[],
    persist: boolean,
    held: (kind: ArchiveKind, id: string) => boolean,
    parentOf?: (id: string) => string | undefined,
    applied?: () => void,
  ): Promise<void> {
    const epoch = this.#archiveEpoch;
    const touched = this.#watch();
    let rows: ArchiveRow[];
    try {
      rows = await gather(this.#persist!, this.#o.workspaceId, ids, held, parentOf);
    } finally {
      this.#watchers.delete(touched);
    }
    if (this.#stopped || epoch !== this.#archiveEpoch) return;
    this.#applyArchived(
      rows.filter((r) => !touched.has(r.row.id) && !held(r.kind, r.row.id)),
      persist,
    );
    applied?.();
  }

  /** Archived rows into `confirmed` (one change batch); `persist` writes them to `entities` too. */
  #applyArchived(rows: readonly ArchiveRow[], persist: boolean): void {
    for (const { kind, row, rev } of rows) {
      if (row.workspaceId !== this.#o.workspaceId) continue;
      this.#setConfirmed(kind, row, row.id);
      if (persist) {
        // Guarded like every entity write; it drops the archive row (disjointness).
        this.#admitted.delete(row.id);
        this.#persist!.queue({ type: "putEntity", kind, row, rev });
      } else this.#admitted.add(row.id);
      this.#recompute(kind, row.id);
    }
    this.#emitChanges();
  }

  #watch(): Set<string> {
    const ids = new Set<string>();
    this.#watchers.add(ids);
    return ids;
  }

  #emitArchive(e: ArchiveEvent): void {
    for (const cb of this.#archiveCbs) this.#callback(() => cb(e));
  }

  #clearArchiveTimer(): void {
    clearTimeout(this.#archiveTimer);
    this.#archiveTimer = undefined;
    const wake = this.#archiveWake;
    this.#archiveWake = null;
    wake?.();
  }

  /**
   * Start the pull unless it runs, is complete, or waits for the first catch-up. After a failed
   * page it waits `ARCHIVE_RETRY_MS` whatever the link does (the HTTP fallback opens a link on every
   * 5 s poll), then retries at once if a link is open, else at the next open.
   */
  #maybePull(): void {
    if (this.#stopped || !this.#hydrated || !this.#archiveArmed || this.#archiveComplete.value) return;
    if (this.#archiveRunning === this.#archiveEpoch) return;
    const wait = this.#archiveRetryAt - this.#now();
    if (wait > 0) {
      this.#archiveTimer ??= setTimeout(() => {
        this.#archiveTimer = undefined;
        if (this.#linkOpen) this.#maybePull();
      }, wait);
      return;
    }
    this.#clearArchiveTimer();
    void this.#pull(this.#archiveEpoch);
  }

  #now(): number {
    return this.#o.now?.() ?? Date.now();
  }

  /** One page at a time until the pass is complete, a page fails, a reset or `stop()`. */
  async #pull(epoch: number): Promise<void> {
    this.#archiveRunning = epoch;
    const live = () => !this.#stopped && epoch === this.#archiveEpoch;
    try {
      while (live() && !this.#archiveComplete.value) {
        const touched = this.#watch();
        let page: ArchivePage;
        try {
          page = await this.#transport!.archive(this.#archiveCursor ?? "");
        } catch (e) {
          if (!live()) return;
          if (e instanceof RateLimitedError) {
            await this.#archiveSleep(e.retryAfterMs);
            continue;
          }
          if (e instanceof HttpStatusError && e.status === 400 && this.#archiveCursor !== undefined && !this.#archiveReset) {
            // The server no longer accepts the saved cursor: drop it, in memory and in meta
            // ("" reads as no cursor), and restart the pass at once. Once per pass: a 400 on "",
            // or a second one in the same pass (a server that rejects the cursors it issues), is an
            // ordinary failure (the floor below), so it cannot loop hot.
            this.#archiveReset = true;
            this.#archiveCursor = undefined;
            this.#persist!.queue({ type: "putMeta", key: `archive:${this.#o.workspaceId}`, value: "", ifMeta: this.#archiveIf() });
            continue;
          }
          // Offline, a server error, or a halt (401/403/404: the transport stopped itself and
          // opens no link until `start()`): retry after the floor, on an open link.
          this.#archiveRetryAt = this.#now() + ARCHIVE_RETRY_MS;
          this.#archiveRunning = -1;
          this.#maybePull(); // only arms the timer
          return;
        } finally {
          this.#watchers.delete(touched);
        }
        if (!live()) return;
        this.#applyPage(page, touched);
      }
    } finally {
      if (this.#archiveRunning === epoch) this.#archiveRunning = -1;
    }
  }

  #archiveSleep(ms: number): Promise<void> {
    return new Promise((resolve) => {
      this.#archiveWake = resolve;
      this.#archiveTimer = setTimeout(() => {
        this.#archiveTimer = undefined;
        this.#archiveWake = null;
        resolve();
      }, ms);
    });
  }

  /** The condition of an archive write: the generation this tab currently knows (`#archiveGen`,
   *  replaced only by its own bootstrap). It is the pass's own generation only because every caller
   *  checked `live()` (the epoch) first: a pass from before a replace never gets here. */
  #archiveIf(): IfMeta {
    return { key: `archiveGen:${this.#o.workspaceId}`, value: this.#archiveGen };
  }

  /**
   * One archive page (spec §5.4), synchronously: a row the store holds, or a delta touched during
   * the request, keeps the store's copy; a link of a task the store holds joins it (the bootstrap's
   * rule: the device holds every link of every task it holds); the rest goes to the archive with
   * rev = the page's sync_id. The next cursor is written in the same persistence batch.
   */
  #applyPage(page: ArchivePage, touched: ReadonlySet<string>): void {
    const ws = this.#o.workspaceId;
    const persist = this.#persist!;
    const rev = page.syncId;
    const ifMeta = this.#archiveIf();
    const tasks: Task[] = [];
    const links: TaskTag[] = [];
    for (const t of page.tasks) {
      if (t.workspaceId !== ws || touched.has(t.id) || this.#tasks.confirmed.has(t.id)) continue;
      persist.queue({ type: "putArchive", kind: "task", row: t, rev, ifMeta });
      tasks.push(t);
    }
    for (const l of page.taskTags) {
      if (l.workspaceId !== ws || touched.has(l.id) || this.#taskTags.confirmed.has(l.id)) continue;
      if (!this.#tasks.confirmed.has(l.taskId)) {
        persist.queue({ type: "putArchive", kind: "task_tag", row: l, rev, ifMeta });
        links.push(l);
        continue;
      }
      this.#taskTags.applyConfirmed(l, l.id);
      if (this.#admitted.has(l.taskId)) {
        // Its task is in memory only: so is the link.
        this.#admitted.add(l.id);
        persist.queue({ type: "putArchive", kind: "task_tag", row: l, rev, ifMeta });
      } else persist.queue({ type: "putEntity", kind: "task_tag", row: l, rev });
      this.#recompute("task_tag", l.id);
    }
    const next = page.nextCursor;
    persist.queue({ type: "putMeta", key: `archive:${ws}`, value: next === "" ? ARCHIVE_COMPLETE : next, ifMeta });
    this.#archiveCursor = next === "" ? undefined : next;
    if (next === "") {
      this.#archiveComplete.value = true;
      this.#archiveReset = false;
    }
    // The change batch first (as `#applySnapshot`): a subscriber of either feed that reacts at
    // once never finds this page's link changes still waiting in `#changed`.
    this.#emitChanges();
    if (tasks.length + links.length > 0) this.#emitArchive({ kind: "rows", tasks, links });
  }

  // ---- client -> server ----

  /** While anything is held, whether `m` is sent: a settings mutation that is not held itself. */
  #sendable(m: Mutation): boolean {
    return m.entity === EntityKind.USER_SETTINGS && !this.#held.has(m.clientMutId);
  }

  #nextBatch(): Mutation[] {
    const batch: Mutation[] = [];
    let bytes = FRAME_OVERHEAD;
    // While anything is held (PAYMENT_REQUIRED, ADR 0064) only settings mutations go: the server applies them without
    // access, none depends on a data mutation, and every data mutation waits behind the held ones, in order.
    const settingsOnly = this.#held.size > 0;
    for (const m of this.#outbox.all()) {
      if (settingsOnly && !this.#sendable(m)) continue;
      if (batch.length >= MAX_PUSH_MUTATIONS) break;
      const size = encodedSize(m);
      // A single oversized mutation still goes out alone; the server accepts frames up to 16 MiB.
      if (batch.length > 0 && bytes + size > MAX_PUSH_BYTES) break;
      batch.push(m);
      bytes += size;
    }
    return batch;
  }

  /** At most one push in flight; the next one is sent when its result arrives. */
  #pump(): void {
    if (!this.#linkOpen || this.#inflight !== 0 || this.#stopped) return;
    const batch = this.#nextBatch();
    if (batch.length === 0) return;
    const token = ++this.#pushSeq;
    const epoch = this.#linkEpoch;
    this.#inflight = token;
    this.#refreshStatus();
    this.#transport!
      .push(create(PushSchema, { workspaceId: this.#o.workspaceId, mutations: batch }))
      .then(
        (r) => {
          this.#onPushResult(r);
          this.#inflight = 0;
          // An answer that leaves some mutation without a verdict is a failure: back off instead
          // of resending in a tight loop. A held mutation had its verdict.
          if (batch.some((m) => this.#outbox.has(m.clientMutId) && !this.#held.has(m.clientMutId))) {
            this.#transport?.fail();
          } else {
            this.#pump();
          }
          this.#refreshStatus();
          this.#emitChanges();
        },
        () => {
          // Link lost, POST failed or aborted: the entries stay in the outbox and are resent when
          // a link opens again (the server dedupes).
          this.#inflight = 0;
          // Rejected late, after a newer link opened (its open() found this push in flight):
          // nobody else will send the entries now.
          if (epoch !== this.#linkEpoch) this.#pump();
          this.#refreshStatus();
        },
      );
  }

  #onPushResult(r: PushResult): void {
    const persist = this.#persist!;
    // Mutations that left the overlay, recomputed together (one batch-member scan), then the
    // rejects reported in order, each after its rollback.
    const settled: Mutation[] = [];
    const rejects: RejectInfo[] = [];
    for (const res of r.results) {
      if (res.result.case === undefined) continue; // no verdict: keep the mutation
      if (res.result.case === "reject" && res.result.value.code === RejectCode.PAYMENT_REQUIRED) {
        // No access (ADR 0064): not a rollback. The entry stays in the outbox (persisted, in order) and the overlay,
        // held until the entitlement row allows editing or a new link opens; no onReject.
        if (this.#outbox.has(res.clientMutId) && !this.#held.has(res.clientMutId)) {
          this.#held.add(res.clientMutId);
          this.#heldCount.value = this.#held.size;
        }
        continue;
      }
      const m = this.#outbox.reject(res.clientMutId);
      if (m === undefined) continue; // duplicate result: already handled
      if (this.#held.delete(res.clientMutId)) this.#heldCount.value = this.#held.size;
      persist.queue({ type: "delOutbox", clientMutId: res.clientMutId });
      const wasApplied = this.#applied.delete(res.clientMutId);
      if (res.result.case === "ack") {
        const syncId = res.result.value.syncId;
        if (wasApplied) continue; // its change already arrived; the overlay never held it
        // Keep the effect in the overlay until the cursor reaches syncId.
        if (syncId > this.#cursor) {
          const a = { mutation: m, syncId };
          this.#acked.push(a);
          this.#ackedById.set(m.clientMutId, a);
        } else settled.push(m);
      } else {
        settled.push(m);
        rejects.push({ mutation: m, code: res.result.value.code, message: res.result.value.message });
      }
    }
    this.#syncPending(); // before any onReject callback below reads `pending`
    if (settled.length > 0) for (const [id, kind] of this.#touched(settled)) this.#recompute(kind, id);
    for (const info of rejects) for (const cb of this.#rejectCbs) this.#callback(() => cb(info));
  }
}

export function createSyncEngine(opts: SyncEngineOptions): SyncEngine {
  return new Engine(opts);
}
