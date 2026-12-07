import { untrack } from "svelte";
import type { SyncEngine } from "../sync";
import { listDepth } from "./list";
import {
  assembleRows,
  listFacts,
  listSection,
  listTagIds,
  priorityBuckets,
  sameTagIds,
  scheduledIds,
  tagBuckets,
  withoutNotes,
  type ListSection,
  type PriorityBuckets,
  doneSince,
  type Row,
  type SidebarClock,
  type SidebarMode,
  type SidebarRowsOptions,
  type TagBuckets,
} from "./sidebar";

// The reactive sidebar rows (M2b spec §4.1, budget §8.2 as re-scoped by the controller): the same
// rows as `sidebarRows`, but each list's data lives in its own cached `$derived` chain, reading only
// that list's tasks. One change in the store re-derives the chain of the list it touched, then the
// outer `$derived` re-walks the tree and concatenates the cached sections; a full build happens once,
// at start-up.

type Tree = Pick<SyncEngine, "lists" | "listsIn" | "tasksIn" | "scheduledIn" | "tasks" | "tags" | "taskTags" | "taskTagLink">;
type TagIds = ReadonlyMap<string, readonly string[]>;

/**
 * Tag mode's shared state: the live tag ids of every task (the reactive `tagIdsByTask`), the lists
 * whose tasks' tag ids changed since the previous value (`null` = every list: the first value), and
 * the value's sequence number (a list slice that missed one recomputes).
 */
interface TagState {
  byTask: TagIds;
  lists: ReadonlySet<string> | null;
  seq: number;
}

const NONE: ReadonlySet<string> = new Set();
const SEP = "\u0000";

/**
 * One list's chain of deriveds. `facts` reads the list's task proxies (hundreds of dependencies) and
 * the mode (lists or backlog: a switch re-derives each list's chain once, M5a A33), nothing else. `scheduled` (the "hide scheduled" filter) is a derived of its own: off it reads nothing, on it reads every task's `scheduleKind` once and re-runs only when one changes. `key` is the lingering ids of this list joined into one string (a string compares by
 * value, a set would not), so `ids` and the sections re-derive when THIS list's lingering ids change,
 * not when any lingering id of the workspace does. `section` and `buckets` depend on `facts`, `ids`
 * and a few list fields only: when just the lingering set changed, Svelte checks three dependencies
 * instead of re-validating every task source of the list. Tag mode adds `tagIds`, this list's slice
 * of the shared `TagState`: it is recomputed only when this list's facts changed, the state names
 * this list, or the slice missed a state; otherwise (and when the recomputed slice is equal,
 * `sameTagIds`) it returns its previous value, so `tags` (new rows) re-derives only for the lists a
 * link change touched. Only the chain the current mode reads runs.
 *
 * A `$derived` created while the outer one runs would be treated as its local value and never
 * tracked (Svelte's `push_reaction_value`), so the chain is created inside its own `$effect.root`:
 * a detached owner that `stop` destroys.
 */
class ListMemo {
  readonly stop: () => void;
  #section!: () => ListSection | undefined;
  #buckets!: () => PriorityBuckets;
  #tags!: () => TagBuckets;
  constructor(e: Tree, id: string, mode: () => SidebarMode, hide: () => boolean, notes: () => boolean, doneSubtasks: () => boolean, lingeringKey: () => string, tagState: () => TagState, now: () => number) {
    this.stop = $effect.root(() => {
      // "Hide notes" (notes 2026-11-21): the notes and their subtrees leave the facts, so every view and count follows.
      const facts = $derived.by(() => (notes() ? withoutNotes(e, listFacts(e, id, mode())) : listFacts(e, id, mode())));
      // "Hide scheduled": the ids of this list's scheduled tasks, apart from `facts` (see `scheduledIds`).
      // Off (or in the backlog, which has no dates) it is the shared empty set and reads nothing.
      const scheduled = $derived.by(() => (mode() === "lists" && hide() ? scheduledIds(e, id) : NONE));
      // Memoized by string value so unchanged lingering ids return the same Set reference without an extra `$derived`.
      let lastKey = "";
      let lastSet = NONE;
      const ids = $derived.by(() => {
        const k = lingeringKey();
        if (k === lastKey) return lastSet;
        lastKey = k;
        return (lastSet = k === "" ? NONE : new Set(k.split(SEP)));
      });
      const section = $derived.by(() => {
        const l = e.lists.get(id);
        return l ? listSection(l, listDepth(e, id), facts, ids, doneSince(now()), scheduled, doneSubtasks()) : undefined;
      });
      const buckets = $derived.by(() => priorityBuckets(facts, ids, scheduled));
      // What the previous run saw: the slice is returned again while nothing of this list changed.
      let last: TagIds | undefined;
      let lastFacts: readonly unknown[] | undefined;
      let lastSeq = -1;
      const tagIds = $derived.by(() => {
        const st = tagState();
        const touched = last === undefined || facts !== lastFacts || st.lists === null || st.seq !== lastSeq + 1 || st.lists.has(id);
        lastFacts = facts;
        lastSeq = st.seq;
        if (!touched) return last as TagIds;
        // The first slice is the shared map itself (`tagBuckets` only looks up this list's tasks), as
        // in the pure path; it changes in place, so it is never compared, only replaced.
        if (last === undefined) return (last = st.byTask);
        const next = listTagIds(st.byTask, facts);
        if (last === st.byTask || !sameTagIds(last, next)) last = next;
        return last;
      });
      const tags = $derived.by(() => tagBuckets(facts, tagIds, ids, scheduled));
      this.#section = () => section;
      this.#buckets = () => buckets;
      this.#tags = () => tags;
    });
  }
  get section(): ListSection | undefined {
    return this.#section();
  }
  get buckets(): PriorityBuckets {
    return this.#buckets();
  }
  get tags(): TagBuckets {
    return this.#tags();
  }
}

/**
 * The sidebar rows of an engine, re-derived by list. `input` is read inside deriveds.
 *
 * Contract for the sets in `input`: `collapsed` and `doneOpen` are read by the outer `$derived`
 * only (`SvelteSet.has` of an ABSENT id depends on the whole set, so sections must not read them):
 * a toggle costs one cheap re-walk of the tree and no list re-derives. `lingering` reaches a list
 * only through its own filtered view (`ListMemo`): completing a task (the status change plus
 * `lingering.add`) and the end of its linger re-derive that one list. Pass `SvelteSet`s: a plain
 * `Set` mutated in place does not update the rows (for `collapsed` / `doneOpen` only when `input`
 * re-runs), and a plain `lingering` never updates at all, even when `input` re-runs, because its
 * `$derived` sees the same instance.
 *
 * `clock.now` is read when a list's section is built (the 90-day "Completed" window, `doneSince`);
 * a section is not rebuilt by the passing of time alone.
 *
 * Each list's chain has its own detached `$effect.root` (see `ListMemo`): call `dispose()` when the
 * owner goes away (a component's `onDestroy`); `rows` is `[]` from then on.
 */
export function createSidebarRows(
  e: Tree,
  input: () => SidebarRowsOptions,
  clock: SidebarClock = {},
): { readonly rows: Row[]; dispose(): void } {
  const now = clock.now ?? Date.now;
  // Its own derived: the lingering views re-run when this *value* changes, not when the input
  // closure re-runs because some other field did.
  const lingering = $derived(input().lingering);
  const mode = $derived(input().mode ?? "lists");
  const hide = $derived(input().hideScheduled ?? false);
  const hideNotes = $derived(input().hideNotes ?? false);
  const doneSubtasks = $derived(!(input().hideCompletedSubtasks ?? false));
  let disposed = false;

  /**
   * The lingering ids by the list their task is in now (a lingering task may have been moved), each
   * list's ids joined into one string. One pass over the lingering set.
   */
  const lingeringByList = $derived.by(() => {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity
    const byList = new Map<string, string[]>();
    for (const id of lingering) {
      const listId = e.tasks.get(id)?.listId;
      if (listId === undefined) continue;
      const ids = byList.get(listId);
      if (ids) ids.push(id);
      else byList.set(listId, [id]);
    }
    // eslint-disable-next-line svelte/prefer-svelte-reactivity
    const keys = new Map<string, string>();
    for (const [listId, ids] of byList) keys.set(listId, ids.sort().join(SEP));
    return keys;
  });

  // Tag mode only (deriveds are lazy): the reactive `tagIdsByTask`, kept incrementally. Links are
  // immutable (CREATE and PURGE only, ADR 0007), so the state depends on ONE signal for all of them:
  // the link map's key set (`keys()` tracks the map's version, which every CREATE / PURGE bumps). It
  // diffs the link ids against the ones it has seen and reads only new links, as plain rows
  // (`taskTagLink`: no `SvelteMap` signal per key, no `$state` proxy); the tags' liveness is tracked
  // (one `deletedAt` per tag). Measured with 7 000 links: per-link tracking (`taggedWith` per tag)
  // made the first build ~10 ms slower, and reading the links through the reactive map ~4 ms. A task's array in `byTask` is
  // replaced, never mutated after the first state, so a list slice holding the old one sees the
  // difference.
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  const links = new Map<string, { taskId: string; tagId: string }>(); // every link seen, by link id
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  const byTask = new Map<string, readonly string[]>();
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  let applied: ReadonlySet<string> = new Set<string>(); // the live tag ids byTask reflects
  let tagSeq = 0;
  const tagState = $derived.by((): TagState => {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity
    const live = new Set<string>();
    for (const t of e.tags.values()) if (!t.deletedAt) live.add(t.id);
    // Track the link map's key-set version signal (bumped on every CREATE / PURGE).
    const keys = e.taskTags.keys();
    const first = tagSeq === 0;
    const changed: string[] = [];
    const add = (taskId: string, tagId: string) => {
      const ids = byTask.get(taskId) as string[] | undefined;
      if (first && ids) ids.push(tagId); // nobody has seen the arrays yet: no copies
      else byTask.set(taskId, ids ? [...ids, tagId] : [tagId]);
      if (!first) changed.push(taskId);
    };
    const remove = (taskId: string, tagId: string) => {
      const ids = (byTask.get(taskId) ?? []).filter((x) => x !== tagId);
      if (ids.length > 0) byTask.set(taskId, ids);
      else byTask.delete(taskId);
      changed.push(taskId);
    };
    untrack(() => {
      const addLink = (id: string) => {
        const link = e.taskTagLink(id);
        if (!link) return;
        links.set(id, link);
        if (live.has(link.tagId)) add(link.taskId, link.tagId);
      };
      if (first) {
        for (const id of keys) addLink(id);
        return;
      }
      const fresh: string[] = [];
      for (const id of keys) if (!links.has(id)) fresh.push(id);
      // Purged links: `links` has keys no longer in `e.taskTags` (checked directly, no 7k Set).
      if (links.size + fresh.length !== e.taskTags.size) {
        for (const [id, l] of links) {
          if (e.taskTagLink(id) !== undefined) continue;
          if (applied.has(l.tagId)) remove(l.taskId, l.tagId);
          links.delete(id);
        }
      }
      // Tags trashed or restored: their links leave or join byTask.
      let liveChanged = live.size !== applied.size;
      if (!liveChanged) for (const id of live) if (!applied.has(id)) liveChanged = true;
      if (liveChanged) {
        for (const l of links.values()) {
          const was = applied.has(l.tagId);
          const is = live.has(l.tagId);
          if (was && !is) remove(l.taskId, l.tagId);
          else if (is && !was) add(l.taskId, l.tagId);
        }
      }
      for (const id of fresh) addLink(id);
    });
    applied = live;
    const seq = ++tagSeq;
    if (first) return { byTask, lists: null, seq };
    // eslint-disable-next-line svelte/prefer-svelte-reactivity
    const lists = new Set<string>();
    // Untracked: where a task is now matters for this diff only; a move changes both lists' facts.
    untrack(() => {
      for (const taskId of changed) {
        const listId = e.tasks.get(taskId)?.listId;
        if (listId !== undefined) lists.add(listId);
      }
    });
    return { byTask, lists, seq };
  });

  // A plain Map on purpose: only touched while a derived runs, never read by the UI.
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  const memos = new Map<string, ListMemo>();

  function memo(id: string, visited: Set<string>): ListMemo {
    visited.add(id);
    let m = memos.get(id);
    if (!m) {
      m = new ListMemo(e, id, () => mode, () => hide, () => hideNotes, () => doneSubtasks, () => lingeringByList.get(id) ?? "", () => tagState, now);
      memos.set(id, m);
    }
    return m;
  }

  const rows = $derived.by(() => {
    if (disposed) return []; // still observed after dispose: never create memos again
    const o = input();
    // eslint-disable-next-line svelte/prefer-svelte-reactivity
    const visited = new Set<string>(); // scratch of this run, never read reactively
    const out = assembleRows(e, o, {
      list: (id) => memo(id, visited).section,
      buckets: (id) => memo(id, visited).buckets,
      tags: (id) => memo(id, visited).tags,
    });
    // Drop the memos of lists that are gone or trashed; hidden (collapsed) lists keep theirs.
    for (const id of memos.keys()) {
      if (visited.has(id)) continue;
      const l = e.lists.get(id);
      if (l && !l.deletedAt) continue;
      memos.get(id)?.stop();
      memos.delete(id);
    }
    return out;
  });

  return {
    get rows() {
      return disposed ? [] : rows;
    },
    dispose() {
      disposed = true;
      for (const m of memos.values()) m.stop();
      memos.clear();
      links.clear();
      byTask.clear();
    },
  };
}
