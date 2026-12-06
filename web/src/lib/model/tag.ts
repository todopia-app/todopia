import { create } from "@bufbuild/protobuf";
import { timestampMs } from "@bufbuild/protobuf/wkt";
import { EntityKind, Op, TagSchema, type Tag } from "../core/pb/todopia/sync/v1/entities_pb";
import { MutationSchema, type Mutation } from "../core/pb/todopia/sync/v1/sync_pb";
import { uuidv7 } from "../core/id";
import type { SyncEngine } from "../sync";
import { HUES, type Hue } from "./list";

// Tag builders and selectors (M2c spec §5.1). Builders mirror `server/internal/sync/entity/tag.go`
// (mask paths `name, color, sort_key`) and leave `clientMutId` (and, on a DELETE, `trashBatchId`)
// empty for the command runner. Engine reads include trashed tags and links to trashed or absent
// tags, so every selector filters.

type TagReads = Pick<SyncEngine, "tags" | "tagsOf">;

/** The server's tag-name limit, in runes. */
export const TAG_NAME_MAX = 64;

// Go's `unicode.IsSpace` (what the server trims and rejects) is JS `\s` plus U+0085 (NEL).
const SPACE = /[\s\u0085]/u;
const EDGE_SPACE = /^[\s\u0085]+|[\s\u0085]+$/gu;

/**
 * A valid tag name from user input, or null: trimmed, NUL dropped, 1-`TAG_NAME_MAX` runes, no
 * whitespace (tags read as hashtags; the server enforces the same).
 */
export function cleanTagName(s: string): string | null {
  const name = s.replaceAll("\u0000", "").replace(EDGE_SPACE, "");
  if (name === "" || SPACE.test(name) || Array.from(name).length > TAG_NAME_MAX) return null;
  return name;
}

const byName = (a: Tag, b: Tag) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** Live tags, alphabetical, then by id. */
export function liveTags(e: Pick<SyncEngine, "tags">): Tag[] {
  return [...e.tags.values()].filter((t) => !t.deletedAt).sort(byName);
}

/** The live tag with this name, case-insensitively; the lowest id when an offline duplicate exists. */
export function findTagByName(e: Pick<SyncEngine, "tags">, name: string): Tag | undefined {
  const want = name.toLowerCase();
  let found: Tag | undefined;
  for (const t of e.tags.values()) {
    if (t.deletedAt || t.name.toLowerCase() !== want) continue;
    if (!found || t.id < found.id) found = t;
  }
  return found;
}

/** The live tags of a task, alphabetical (links to trashed or absent tags are hidden). */
export function liveTagsOf(e: TagReads, taskId: string): Tag[] {
  const tags: Tag[] = [];
  for (const link of e.tagsOf(taskId)) {
    const t = e.tags.get(link.tagId);
    if (t && !t.deletedAt) tags.push(t);
  }
  return tags.sort(byName);
}

/**
 * The hue after the most recently created live tag's, round robin (as `nextHue` for lists).
 * "Newest" is `createdAt`, then id; a tag without `createdAt` (created here, delta not yet
 * arrived) is the newest of all. No tag, or an unknown colour, gives `blue`.
 */
export function nextTagHue(e: Pick<SyncEngine, "tags">): Hue {
  const at = (t: Tag) => (t.createdAt ? timestampMs(t.createdAt) : Infinity);
  let newest: Tag | undefined;
  for (const t of e.tags.values()) {
    if (t.deletedAt) continue;
    if (!newest || at(t) > at(newest) || (at(t) === at(newest) && t.id > newest.id)) newest = t;
  }
  const i = newest ? (HUES as readonly string[]).indexOf(newest.color) : -1;
  return i < 0 ? "blue" : (HUES[(i + 1) % HUES.length] ?? "blue");
}

/** `id` is optional so a command can create a tag and its link in one step (the link id needs it). */
export function createTag(o: { id?: string; name: string; color: Hue; sortKey: string }): Mutation {
  const id = o.id ?? uuidv7();
  return create(MutationSchema, {
    clientMutId: "",
    id,
    entity: EntityKind.TAG,
    op: Op.CREATE,
    patch: {
      case: "tag",
      value: create(TagSchema, { id, name: o.name, color: o.color, sortKey: o.sortKey }),
    },
    mask: { paths: ["name", "color", "sort_key"] },
  });
}

type TagInit = Omit<Partial<Tag>, "$typeName" | "$unknown">;

function update(tag: Tag, fields: TagInit, paths: string[]): Mutation {
  return create(MutationSchema, {
    clientMutId: "",
    id: tag.id,
    entity: EntityKind.TAG,
    op: Op.UPDATE,
    patch: { case: "tag", value: create(TagSchema, { id: tag.id, ...fields }) },
    mask: { paths },
  });
}

export function renameTag(tag: Tag, name: string): Mutation {
  return update(tag, { name }, ["name"]);
}

export function setTagColor(tag: Tag, color: Hue): Mutation {
  return update(tag, { color }, ["color"]);
}

/** Soft delete (trash). `trashBatchId` stays "": the runner fills it with a fresh uuidv7. */
export function trashTag(tag: Tag): Mutation {
  return create(MutationSchema, {
    clientMutId: "",
    id: tag.id,
    entity: EntityKind.TAG,
    op: Op.DELETE,
    trashBatchId: "",
  });
}
