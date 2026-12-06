import { create } from "@bufbuild/protobuf";
import { EntityKind, Op, TaskSchema, type Task } from "../core/pb/todopia/sync/v1/entities_pb";
import { MutationSchema, type Mutation } from "../core/pb/todopia/sync/v1/sync_pb";

// The generic one-UPDATE task builder. It lives apart from `task.ts` so that `schedule.ts` can use
// it while `task.ts` (`createTask`) uses `schedule.ts`'s `scheduleFields`: the two must not import
// each other (`no-circular`). Like every builder it leaves `clientMutId` empty: the runner fills it.

export type TaskInit = Omit<Partial<Task>, "$typeName" | "$unknown">;

/** One UPDATE of a task: `fields` carries the values, `paths` (proto names) says which of them are written. */
export function updateTask(task: Task, fields: TaskInit, paths: string[]): Mutation {
  return create(MutationSchema, {
    clientMutId: "",
    id: task.id,
    entity: EntityKind.TASK,
    op: Op.UPDATE,
    patch: { case: "task", value: create(TaskSchema, { id: task.id, ...fields }) },
    mask: { paths },
  });
}
