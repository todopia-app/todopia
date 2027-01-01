import { SvelteMap } from "svelte/reactivity";
import {
  ScheduleKind,
  type Attachment,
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
import type { Mutation } from "../core/pb/todopia/sync/v1/sync_pb";
import { dayBuckets } from "./day-index";
import { rebase, type Entity } from "./rebase";

/** An indexer returns one key or several (an empty array = not indexed). */
type Indexers<T> = Record<string, (e: T) => string | readonly string[]>;

function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b) return false;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((v, i) => same(v, b[i]));
  const ao = a as Record<string, unknown>;
  const bo = b as Record<string, unknown>;
  let n = 0;
  for (const k in ao) {
    if (!Object.hasOwn(ao, k)) continue;
    n++;
    if (!Object.hasOwn(bo, k) || !same(ao[k], bo[k])) return false;
  }
  for (const k in bo) if (Object.hasOwn(bo, k)) n--;
  return n === 0;
}

/**
 * Display order of siblings: sort keys are byte-ordered (the server stores them COLLATE "C", so
 * uppercase sorts before lowercase), ties broken by id. Rows without a sort key (links) order by id.
 */
export function compareOrder(a: { sortKey?: string; id: string }, b: { sortKey?: string; id: string }): number {
  const ka = a.sortKey ?? "";
  const kb = b.sortKey ?? "";
  if (ka !== kb) return ka < kb ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

interface Ordered<T> {
  sortKey: string;
  id: string;
  e: T;
}

const EMPTY: readonly never[] = [];

/**
 * The ids under one index key, with a version signal of its own and a lazily cached sorted entity
 * array (invalidated on membership or `sortKey` change). A reader of a key tracks only that key,
 * whether or not the bucket has members: a `SvelteMap`/`SvelteSet` keyed by the index key would
 * make a read of a missing key depend on the whole map, so every reader of an empty day would
 * re-run on any change anywhere.
 */
class Bucket<T extends Entity = Entity> {
  // Plain set: readers are notified through `#version`, written only by `add` / `remove` / `resort`.
  readonly ids = new Set<string>();
  /** True once a reactive reader asked for the key: such a bucket is kept when it empties. */
  observed = false;
  /** Lazily built sorted entity array (`undefined` = dirty); callers receive a shallow copy. */
  sorted: T[] | undefined;
  #version = $state(0);

  track(): void {
    if ($effect.tracking()) {
      this.observed = true;
      void this.#version;
    }
  }
  add(id: string): void {
    this.ids.add(id);
    this.sorted = undefined;
    this.#version++;
  }
  remove(id: string): void {
    this.ids.delete(id);
    this.sorted = undefined;
    this.#version++;
  }
  resort(): void {
    this.sorted = undefined;
    this.#version++;
  }
}

/** One `$state` counter: the signal of an index's key set (`keysOf`, and missing keys of sparse indexes). */
class Version {
  #v = $state(0);
  track(): void {
    if ($effect.tracking()) void this.#v;
  }
  bump(): void {
    this.#v++;
  }
}

/**
 * A bucket whose signal belongs to no running reaction. A `$state` created while an effect or
 * derived runs is, in Svelte 5, never a dependency of that reaction in the same run, so a reader
 * that creates the bucket of a missing key would not track it. A throwaway root effect gives the
 * signal its own scope; the reaction that asked for it then tracks it normally.
 */
function newBucket<T extends Entity>(): Bucket<T> {
  let b!: Bucket<T>;
  $effect.root(() => {
    b = new Bucket<T>();
  })();
  return b;
}

/**
 * One entity kind. `confirmed` is the last server state (plain Map); `visible` is confirmed with
 * pending mutations rebased on top, as a reactive SvelteMap of `$state` objects. Only the sync
 * engine may call the mutating methods. Trashed rows stay in both maps (deletedAt set) until a
 * PURGE removes them.
 */
export class EntityStore<T extends Entity> {
  readonly visible = new SvelteMap<string, T>();
  // Intentionally non-reactive: only `visible` and the indexes are read by the UI.
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  readonly confirmed = new Map<string, T>();
  // Plain mirror of `visible` (id -> `$state` proxy): index reads grab proxies here instead of
  // registering per-row `SvelteMap` dependencies (the bucket signal already covers membership).
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  readonly #proxies = new Map<string, T>();
  // The plain value each visible row was last set to (the rebase result): `recompute` diffs and
  // re-indexes against it, and sorted buckets read `sortKey` from it, never touching the `$state`
  // proxy. Never mutated: replaced.
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  readonly #plain = new Map<string, T>();
  readonly #indexers: Indexers<T>;
  readonly #indexNames: readonly string[];
  // Fixed set of index names, created in the constructor; the signals are per key (`Bucket`).
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  readonly #indexes = new Map<string, Map<string, Bucket<T>>>();
  // Per index: bumped when a bucket gains its first member or loses its last (`keysOf`).
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  readonly #keySets = new Map<string, Version>();

  constructor(indexers: Indexers<T> = {}) {
    this.#indexers = indexers;
    this.#indexNames = Object.keys(indexers);
    for (const name of this.#indexNames) {
      this.#indexes.set(name, new Map()); // eslint-disable-line svelte/prefer-svelte-reactivity
      $effect.root(() => {
        this.#keySets.set(name, new Version());
      })();
    }
  }

  /**
   * The plain value `id` is visible with (the rebase result, never mutated), or undefined: NOT reactive. For a reader
   * that tracks membership by other means and needs only fields that never change (a link's ends, ADR 0007): no
   * `SvelteMap` signal is created for the key and no `$state` proxy is read.
   */
  peek(id: string): T | undefined {
    return this.#plain.get(id);
  }

  /** Record the server state of one entity (null = it no longer exists). Does not touch `visible`. */
  applyConfirmed(row: T | null, id: string): void {
    if (row === null) this.confirmed.delete(id);
    else this.confirmed.set(id, row);
  }

  /**
   * Recompute the visible state of exactly one entity from confirmed + its pending mutations.
   * Returns whether the visible row changed: created, removed, or at least one field differs.
   */
  recompute(id: string, pending: readonly Mutation[]): boolean {
    const confirmed = this.confirmed.get(id);
    const next = (pending.length === 0 ? confirmed : rebase(confirmed, pending)) as T | undefined;
    const prev = this.#proxies.get(id);
    const last = this.#plain.get(id);
    if (next === undefined) {
      if (prev !== undefined) {
        this.#unindex(id, last!);
        this.visible.delete(id);
        this.#proxies.delete(id);
        this.#plain.delete(id);
        return true;
      }
      return false;
    }
    if (prev === undefined || last === undefined) {
      // Shallow copy as the `$state` proxy's target so later in-place property writes on the proxy
      // never mutate `confirmed` (when `next === confirmed`), while `#plain` keeps the immutable ref.
      const entity = $state({ ...next });
      this.visible.set(id, entity);
      this.#proxies.set(id, entity);
      this.#plain.set(id, next);
      this.#index(id, next);
      return true;
    }
    if (next === last) return false;
    // Update in place: the object keeps its identity and only changed fields notify.
    const dst = prev as unknown as Record<string, unknown>;
    const old = last as unknown as Record<string, unknown>;
    // protobuf-es leaves unset message fields without an own property, so iterate the union of
    // keys: a key missing from `next` must be cleared on the visible object.
    const src = next as unknown as Record<string, unknown>;
    let changed = false;
    let sortChanged = false;
    const set = (k: string, v: unknown) => {
      dst[k] = v;
      changed = true;
      if (k === "sortKey") sortChanged = true;
    };
    for (const k in old) if (k !== "$typeName" && Object.hasOwn(old, k) && !same(old[k], src[k])) set(k, src[k]);
    for (const k in src) if (k !== "$typeName" && !Object.hasOwn(old, k) && Object.hasOwn(src, k) && src[k] !== undefined) set(k, src[k]);
    if (!changed) return false; // same value: same index keys and sort order
    this.#plain.set(id, next);
    for (const name of this.#indexNames) {
      const idx = this.#indexers[name]!;
      const was = idx(last);
      const now = idx(next);
      if (was === now) {
        if (sortChanged) {
          const map = this.#indexes.get(name)!;
          if (typeof now === "string") map.get(now)?.resort();
          else for (const k of now) map.get(k)?.resort();
        }
        continue;
      }
      if (typeof was === "string" && typeof now === "string") {
        this.#remove(name, was, id);
        this.#add(name, now, id);
        continue;
      }
      const wa = typeof was === "string" ? [was] : was;
      const na = typeof now === "string" ? [now] : now;
      if (wa.length === 0) {
        for (const k of na) this.#add(name, k, id);
        continue;
      }
      if (na.length === 0) {
        for (const k of wa) this.#remove(name, k, id);
        continue;
      }
      const wasSet = new Set(wa); // eslint-disable-line svelte/prefer-svelte-reactivity
      const nowSet = new Set(na); // eslint-disable-line svelte/prefer-svelte-reactivity
      for (const key of wasSet) if (!nowSet.has(key)) this.#remove(name, key, id);
      for (const key of nowSet) {
        if (!wasSet.has(key)) this.#add(name, key, id);
        else if (sortChanged) this.#indexes.get(name)!.get(key)?.resort();
      }
    }
    return true;
  }

  /** Entities whose `index` key equals `key`, ordered by `compareOrder` (reactive; trashed rows included). */
  in(index: string, key: string): T[] {
    const b = this.#bucket(index, key, true);
    return b === undefined || b.ids.size === 0 ? [] : this.#sortedOf(b).slice();
  }

  /**
   * Entities under any of `keys` of `index`, each once (an entity with several keys appears once),
   * ordered by `compareOrder` (reactive per key; trashed rows included).
   */
  inAny(index: string, keys: Iterable<string>): T[] {
    let first: Bucket<T> | undefined;
    let rest: Bucket<T>[] | undefined;
    for (const key of keys) {
      const b = this.#bucket(index, key, true);
      if (b === undefined || b.ids.size === 0) continue;
      if (first === undefined) first = b;
      else if (b !== first) (rest ??= []).push(b);
    }
    if (first === undefined) return [];
    if (rest === undefined) return this.#sortedOf(first).slice();
    // A throwaway set for de-duplication, never read reactively.
    // eslint-disable-next-line svelte/prefer-svelte-reactivity
    const seen = new Set<string>(first.ids);
    for (const b of rest) for (const id of b.ids) seen.add(id);
    return this.#order(seen);
  }

  /** Ids whose `index` key equals `key` (reactive). */
  by(index: string, key: string): string[] {
    const b = this.#bucket(index, key, true);
    return b === undefined || b.ids.size === 0 ? [] : [...b.ids];
  }

  /**
   * The keys of `index` that have at least one member, in no particular order (reactive: a reader
   * re-runs only when a key gains its first member or loses its last, not on other changes).
   */
  keysOf(index: string): string[] {
    this.#keySets.get(index)!.track();
    const out: string[] = [];
    for (const [key, b] of this.#indexes.get(index)!) if (b.ids.size > 0) out.push(key);
    return out;
  }

  /** Ids of the children of `id` (lists by parent list, tasks by parent task). */
  byParent(id: string): string[] {
    return this.by("parent", id);
  }

  #order(ids: Iterable<string>): T[] {
    const rows: Ordered<T>[] = [];
    for (const id of ids) {
      const e = this.#proxies.get(id);
      const p = this.#plain.get(id);
      if (e !== undefined && p !== undefined) rows.push({ sortKey: (p as { sortKey?: string }).sortKey ?? "", id, e });
    }
    rows.sort(compareOrder);
    return rows.map((r) => r.e);
  }

  #sortedOf(b: Bucket<T>): readonly T[] {
    if (b.sorted !== undefined) return b.sorted;
    if (b.ids.size === 1) {
      for (const id of b.ids) {
        const e = this.#proxies.get(id);
        return (b.sorted = e !== undefined ? [e] : (EMPTY as unknown as T[]));
      }
    }
    return (b.sorted = this.#order(b.ids));
  }

  #index(id: string, e: T): void {
    for (const name of this.#indexNames) {
      const k = this.#indexers[name]!(e);
      if (typeof k === "string") this.#add(name, k, id);
      else for (const key of k) this.#add(name, key, id);
    }
  }

  #unindex(id: string, e: T): void {
    for (const name of this.#indexNames) {
      const k = this.#indexers[name]!(e);
      if (typeof k === "string") this.#remove(name, k, id);
      else for (const key of k) this.#remove(name, key, id);
    }
  }

  /** The bucket of a key. Non-reactive reads of a missing key never allocate a bucket. */
  #bucket(name: string, key: string, read: boolean): Bucket<T> | undefined {
    const idx = this.#indexes.get(name)!;
    let b = idx.get(key);
    if (b === undefined) {
      if (read && !$effect.tracking()) return undefined;
      idx.set(key, (b = newBucket<T>()));
    }
    if (read) b.track();
    return b;
  }

  #add(name: string, key: string, id: string): void {
    const b = this.#bucket(name, key, false)!;
    const first = b.ids.size === 0;
    b.add(id);
    if (first) this.#keySets.get(name)!.bump();
  }

  #remove(name: string, key: string, id: string): void {
    const idx = this.#indexes.get(name)!;
    const b = idx.get(key);
    if (b === undefined) return;
    if (!b.ids.has(id)) return;
    b.remove(id);
    if (b.ids.size === 0) this.#keySets.get(name)!.bump();
    // Nobody read the key: drop the empty bucket (a reader that has, keeps its signal).
    if (b.ids.size === 0 && !b.observed) idx.delete(key);
  }
}

/**
 * A read-only view of a store's visible rows without the trashed ones (`deletedAt` set): `get` and `has` read one key
 * (reactive per key, as `SvelteMap.get`, plus the row's `deletedAt`); `size` and iteration walk every row, so it suits a
 * kind with few rows (goals).
 */
export class LiveRows<T extends { deletedAt?: unknown }> implements ReadonlyMap<string, T> {
  readonly #rows: ReadonlyMap<string, T>;

  constructor(rows: ReadonlyMap<string, T>) {
    this.#rows = rows;
  }

  get(id: string): T | undefined {
    const r = this.#rows.get(id);
    return r !== undefined && r.deletedAt === undefined ? r : undefined;
  }
  has(id: string): boolean {
    return this.get(id) !== undefined;
  }
  get size(): number {
    let n = 0;
    for (const r of this.#rows.values()) if (r.deletedAt === undefined) n++;
    return n;
  }
  entries(): MapIterator<[string, T]> {
    return this.#live().entries();
  }
  keys(): MapIterator<string> {
    return this.#live().keys();
  }
  values(): MapIterator<T> {
    return this.#live().values();
  }
  [Symbol.iterator](): MapIterator<[string, T]> {
    return this.#live().entries();
  }
  forEach(cb: (value: T, key: string, map: ReadonlyMap<string, T>) => void, thisArg?: unknown): void {
    for (const [id, r] of this.#live()) cb.call(thisArg, r, id, this);
  }

  /** A throwaway snapshot of the live rows (iteration reads every row, so every row is a dependency). */
  #live(): Map<string, T> {
    const out = new Map<string, T>(); // eslint-disable-line svelte/prefer-svelte-reactivity
    for (const [id, r] of this.#rows) if (r.deletedAt === undefined) out.set(id, r);
    return out;
  }
}

/** The `batch` index (ADR 0016): a trashed row under its trash batch id; a live row nowhere. */
const trashBatch = (e: List | Task | Tag | Goal | GoalCheckin): string | readonly string[] =>
  e.deletedAt !== undefined && e.trashBatchId !== "" ? e.trashBatchId : EMPTY;

/** The `repeat` index (M5b, plan R9): every task with a rule under one key, trashed and done rows included. */
const repeatKey = (t: Task): string | readonly string[] => (t.rrule !== "" ? "1" : EMPTY);

/**
 * The `scheduled` index (polish: the sidebar's "hide scheduled"): a task with an all-day or a timed
 * schedule under its list id, trashed and done rows included. A reader re-runs when a task gains or
 * loses a schedule in that list, never for a task without one or a move within the calendar.
 */
const scheduledIn = (t: Task): string | readonly string[] =>
  t.scheduleKind === ScheduleKind.ALL_DAY || t.scheduleKind === ScheduleKind.TIMED ? t.listId : EMPTY;

/** The `goal` index (ADR 0100): a step under its goal, trashed and done rows included; a task of no goal nowhere. */
const goalOf = (t: Task): string | readonly string[] => (t.goalId !== "" ? t.goalId : EMPTY);

export const listStore = () => new EntityStore<List>({ parent: (l) => l.parentId, batch: trashBatch });
export const taskStore = () =>
  new EntityStore<Task>({ list: (t) => t.listId, parent: (t) => t.parentTaskId, day: dayBuckets, batch: trashBatch, repeat: repeatKey, scheduled: scheduledIn, goal: goalOf });
export const tagStore = () => new EntityStore<Tag>({ batch: trashBatch });
export const goalStore = () => new EntityStore<Goal>({ batch: trashBatch });
// A check-in under its goal and, trashed with its goal, under the goal's batch (`inBatch`: the trash counts them).
export const goalCheckinStore = () => new EntityStore<GoalCheckin>({ goal: (c) => c.goalId, batch: trashBatch });
/** The life pages' records (ADR 0096), under their collection. */
export const lifeRecordStore = () => new EntityStore<LifeRecord>({ collection: (r) => r.collection });
export const taskTagStore = () => new EntityStore<TaskTag>({ task: (l) => l.taskId, tag: (l) => l.tagId });
export const settingsStore = () => new EntityStore<UserSettings>({ user: (s) => s.userId });
export const attachmentStore = () => new EntityStore<Attachment>({ task: (a) => a.taskId });
// External calendars (ADR 0045): calendars under their account; events under the days they cover
// (the tasks' `dayBuckets`, the long bucket included) and under their calendar.
export const calendarAccountStore = () => new EntityStore<CalendarAccount>({});
export const externalCalendarStore = () => new EntityStore<ExternalCalendar>({ account: (c) => c.accountId });
export const externalEventStore = () => new EntityStore<ExternalEvent>({ day: dayBuckets, calendar: (e) => e.calendarId });
// The account's entitlement (ADR 0064): one row per account; read whole, no index.
export const entitlementStore = () => new EntityStore<Entitlement>({});
