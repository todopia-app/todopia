import MiniSearch from "minisearch";
import { hasTerms, snippet } from "./highlight";
import { normalize } from "./normalize";

/** A task as it crosses to the index. `description` is plain text already (`plainText` of the
 *  markdown runs before the document gets here); `tagIds` are ids, named by `tags()` (A13);
 *  `completedAt` is milliseconds (0 when none); `archived` marks a task the store does not hold. */
export interface IndexDoc {
  id: string;
  title: string;
  description: string;
  tagIds: readonly string[];
  done: boolean;
  completedAt: number;
  archived: boolean;
}

export interface SearchHit {
  id: string;
  score: number;
  /** The indexed terms the query matched (none for a tag-only query). */
  terms: readonly string[];
  /** A matched term matched the title. */
  inTitle: boolean;
  /** About 90 characters of the description around the first match, for a hit not found in its
   *  title (`ranges` index `text`). */
  snippet?: { text: string; ranges: ReadonlyArray<readonly [number, number]> };
}

/** Open and done hits apart, each cut at its limit; the totals count every match. */
export interface CoreResult {
  open: SearchHit[];
  done: SearchHit[];
  openTotal: number;
  doneTotal: number;
}

export interface IndexCore {
  /** Add the documents; one whose id is already indexed is replaced. A store document replaces
   *  the tag ids it had, an archived one adds its own; an archived document never replaces one
   *  the store holds. */
  upsert(docs: readonly IndexDoc[]): void;
  /** Drop the documents and their tag sets; an unknown id is ignored. */
  remove(ids: readonly string[]): void;
  /** Name the live tags (`set`) and drop the names of `remove`; the documents carrying a changed
   *  tag are re-indexed. */
  tags(set: readonly { id: string; name: string }[], remove: readonly string[]): void;
  /** Add and remove task-tag links; the documents present are re-indexed. A link of a document
   *  that is not indexed yet is kept for when it arrives. */
  links(on: readonly { taskId: string; tagId: string }[], off: readonly { taskId: string; tagId: string }[]): void;
  /** Remove every archived document (a bootstrap replace). */
  dropArchived(): void;
  /** `text` (prefix on every term, fuzzy distance 1 from 4 characters, every term must match,
   *  normalized) within the documents that carry, for every inner array of `tags`, at least one of
   *  its tag ids. Empty text with tags lists the documents carrying them: open ones by id
   *  descending (UUIDv7: newest created first), done ones by completion descending. Neither: empty. */
  query(text: string, tags: readonly (readonly string[])[], open: number, done: number): CoreResult;
}

interface Entry {
  title: string;
  description: string;
  done: boolean;
  completedAt: number;
  archived: boolean;
}

/** What MiniSearch indexes: `tags` is the names of the document's live tags, joined. */
interface Indexed {
  id: string;
  title: string;
  description: string;
  tags: string;
}

/** The best `k` of `items` by `cmp` (negative = first), without sorting all of them. */
function topK<T>(items: readonly T[], k: number, cmp: (a: T, b: T) => number): T[] {
  if (k <= 0) return [];
  if (items.length <= k) return [...items].sort(cmp);
  const best: T[] = [];
  for (const item of items) {
    if (best.length === k && cmp(item, best[k - 1]!) >= 0) continue;
    let lo = 0;
    let hi = best.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cmp(item, best[mid]!) < 0) hi = mid;
      else lo = mid + 1;
    }
    best.splice(lo, 0, item);
    if (best.length > k) best.pop();
  }
  return best;
}

const byIdDesc = (a: string, b: string) => (a > b ? -1 : a < b ? 1 : 0);

/** The MiniSearch logic of the task index, pure so it runs in Node tests and in the worker
 *  (`worker.ts` is a thin message shell over it; the only importer of `minisearch`). It owns the
 *  documents' plain text and tag sets, so a tag rename or a link change is one small message
 *  (spec M4b §6.1). Fields title (boost 3), tags (2), description (1). */
export function createIndexCore(): IndexCore {
  const index = new MiniSearch<Indexed>({
    fields: ["title", "description", "tags"],
    idField: "id",
    processTerm: normalize,
    searchOptions: {
      boost: { title: 3, tags: 2, description: 1 },
      prefix: true,
      fuzzy: (term) => (term.length >= 4 ? 1 : 0),
      combineWith: "AND",
    },
  });
  /** The indexed documents (every one is in `index`). */
  const entries = new Map<string, Entry>();
  /** Tag ids of a task, and the tasks of a tag: kept for ids not indexed yet too, so the order of
   *  messages does not matter. */
  const docTags = new Map<string, Set<string>>();
  const tagDocs = new Map<string, Set<string>>();
  /** The names of the live tags. */
  const tagNames = new Map<string, string>();

  const link = (taskId: string, tagId: string) => {
    let tags = docTags.get(taskId);
    if (!tags) docTags.set(taskId, (tags = new Set()));
    tags.add(tagId);
    let docs = tagDocs.get(tagId);
    if (!docs) tagDocs.set(tagId, (docs = new Set()));
    docs.add(taskId);
  };
  const unlink = (taskId: string, tagId: string) => {
    const tags = docTags.get(taskId);
    if (tags?.delete(tagId) && tags.size === 0) docTags.delete(taskId);
    const docs = tagDocs.get(tagId);
    if (docs?.delete(taskId) && docs.size === 0) tagDocs.delete(tagId);
  };
  const unlinkAll = (taskId: string) => {
    for (const tagId of docTags.get(taskId) ?? []) unlink(taskId, tagId);
  };

  const indexDoc = (id: string) => {
    const e = entries.get(id);
    if (!e) return;
    const names: string[] = [];
    for (const tagId of docTags.get(id) ?? []) {
      const name = tagNames.get(tagId);
      if (name !== undefined) names.push(name);
    }
    const doc = { id, title: e.title, description: e.description, tags: names.join(" ") };
    if (index.has(id)) index.replace(doc);
    else index.add(doc);
  };
  const reindexTag = (tagId: string) => {
    for (const id of tagDocs.get(tagId) ?? []) indexDoc(id);
  };

  const carries = (id: string, groups: readonly (readonly string[])[]) => {
    const tags = docTags.get(id);
    return !!tags && groups.every((group) => group.some((t) => tags.has(t)));
  };

  const hitOf = (id: string, score: number, terms: readonly string[], match: Record<string, string[]>): SearchHit => {
    const fields = Object.values(match).flat();
    const inTitle = fields.includes("title");
    const hit: SearchHit = { id, score, terms, inTitle };
    if (!inTitle && fields.includes("description")) {
      const s = snippet(entries.get(id)!.description, terms);
      if (s) hit.snippet = s;
    }
    return hit;
  };

  function textQuery(text: string, groups: readonly (readonly string[])[], open: number, done: number): CoreResult {
    const results = index.search(text, groups.length > 0 ? { filter: (r) => carries(r.id as string, groups) } : undefined);
    const result: CoreResult = { open: [], done: [], openTotal: 0, doneTotal: 0 };
    for (const r of results) {
      const e = entries.get(r.id as string);
      if (!e) continue;
      if (e.done) {
        if (result.done.length < done) result.done.push(hitOf(r.id as string, r.score, r.terms, r.match));
        result.doneTotal++;
      } else {
        if (result.open.length < open) result.open.push(hitOf(r.id as string, r.score, r.terms, r.match));
        result.openTotal++;
      }
    }
    return result;
  }

  function tagQuery(groups: readonly (readonly string[])[], open: number, done: number): CoreResult {
    const first = new Set<string>();
    for (const tagId of groups[0]!) for (const id of tagDocs.get(tagId) ?? []) first.add(id);
    const openIds: string[] = [];
    const doneIds: string[] = [];
    for (const id of first) {
      const e = entries.get(id);
      if (!e || !carries(id, groups)) continue;
      (e.done ? doneIds : openIds).push(id);
    }
    const hit = (id: string): SearchHit => ({ id, score: 0, terms: [], inTitle: false });
    return {
      open: topK(openIds, open, byIdDesc).map(hit),
      done: topK(doneIds, done, (a, b) => entries.get(b)!.completedAt - entries.get(a)!.completedAt || byIdDesc(a, b)).map(hit),
      openTotal: openIds.length,
      doneTotal: doneIds.length,
    };
  }

  return {
    upsert(docs) {
      for (const d of docs) {
        const held = entries.get(d.id);
        // the store is the authority: a stale archived copy never replaces its document
        if (d.archived && held && !held.archived) continue;
        entries.set(d.id, { title: d.title, description: d.description, done: d.done, completedAt: d.completedAt, archived: d.archived });
        if (!d.archived) {
          const keep = new Set(d.tagIds);
          for (const tagId of docTags.get(d.id) ?? []) if (!keep.has(tagId)) unlink(d.id, tagId);
        }
        for (const tagId of d.tagIds) link(d.id, tagId);
        indexDoc(d.id);
      }
    },
    remove(ids) {
      for (const id of ids) {
        unlinkAll(id);
        if (entries.delete(id)) index.discard(id);
      }
    },
    tags(set, remove) {
      for (const t of set) {
        if (tagNames.get(t.id) === t.name) continue;
        tagNames.set(t.id, t.name);
        reindexTag(t.id);
      }
      for (const id of remove) if (tagNames.delete(id)) reindexTag(id);
    },
    links(on, off) {
      const touched = new Set<string>();
      for (const l of on) {
        link(l.taskId, l.tagId);
        touched.add(l.taskId);
      }
      for (const l of off) {
        unlink(l.taskId, l.tagId);
        touched.add(l.taskId);
      }
      for (const id of touched) indexDoc(id);
    },
    dropArchived() {
      for (const [id, e] of entries) {
        if (!e.archived) continue;
        unlinkAll(id);
        entries.delete(id);
        index.discard(id);
      }
      // Links that wait for a document not indexed yet come from the archive (the client sends
      // `links` only for tasks the store does not hold): they go with it.
      for (const id of docTags.keys()) if (!entries.has(id)) unlinkAll(id);
    },
    query(text, tags, open, done) {
      if (!hasTerms(text)) return tags.length === 0 ? { open: [], done: [], openTotal: 0, doneTotal: 0 } : tagQuery(tags, open, done);
      return textQuery(text, tags, open, done);
    },
  };
}
