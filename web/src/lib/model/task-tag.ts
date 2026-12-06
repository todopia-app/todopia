import { create } from "@bufbuild/protobuf";
import { EntityKind, Op, TaskTagSchema, type TaskTag } from "../core/pb/todopia/sync/v1/entities_pb";
import { MutationSchema, type Mutation } from "../core/pb/todopia/sync/v1/sync_pb";
import { uuidBytes } from "../core/id";
import { loadedUuid5 } from "../core/uuid5-chunk";

// Task-tag link builders (M2c spec §5.1, ADR 0007). A link is immutable and has no trash state:
// adding a tag is a CREATE, removing it a PURGE; links are never UPDATEd or DELETEd.

/** The UUIDv5 namespace of link ids: `tasktag.Namespace` in Go (`server/internal/planner/tasktag`). Never change it. */
export const TASK_TAG_NAMESPACE = "b22bf3e1-46d9-4d64-85c8-2ba2376bf4b2";

/**
 * Thrown by `linkId` (so by `addTag`) while UUIDv5's lazy chunk (`core/uuid5-chunk`, shell budget) has not loaded: a command
 * that builds links catches it in `commands/runner.svelte.ts` and runs again once `loadUuid5()` has resolved.
 */
export class UuidNotLoaded extends Error {
  constructor() {
    super("UUIDv5 is not loaded yet");
  }
}

/** The id of the link between a task and a tag: UUIDv5 over the 32 raw bytes `task_id || tag_id`, as `tasktag.LinkID`. Throws `UuidNotLoaded` before the chunk has landed. */
export function linkId(taskId: string, tagId: string): string {
  const m = loadedUuid5();
  if (m === undefined) throw new UuidNotLoaded();
  const data = new Uint8Array(32);
  data.set(uuidBytes(taskId));
  data.set(uuidBytes(tagId), 16);
  return m.uuidv5(TASK_TAG_NAMESPACE, data);
}

/** Idempotent on the server: two devices adding the same pair converge on one row. */
export function addTag(taskId: string, tagId: string): Mutation {
  const id = linkId(taskId, tagId);
  return create(MutationSchema, {
    clientMutId: "",
    id,
    entity: EntityKind.TASK_TAG,
    op: Op.CREATE,
    patch: { case: "taskTag", value: create(TaskTagSchema, { id, taskId, tagId }) },
    mask: { paths: ["task_id", "tag_id"] },
  });
}

export function removeTag(link: TaskTag): Mutation {
  return create(MutationSchema, {
    clientMutId: "",
    id: link.id,
    entity: EntityKind.TASK_TAG,
    op: Op.PURGE,
  });
}
