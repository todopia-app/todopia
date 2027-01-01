import { create, type DescMessage } from "@bufbuild/protobuf";
import {
  EntityKind,
  GoalCheckinSchema,
  GoalSchema,
  LifeRecordSchema,
  ListSchema,
  Op,
  TagSchema,
  TaskSchema,
  TaskTagSchema,
  UserSettingsSchema,
  type Goal,
  type GoalCheckin,
  type LifeRecord,
  type List,
  type Tag,
  type Task,
  type TaskTag,
  type UserSettings,
} from "../core/pb/todopia/sync/v1/entities_pb";
import { MutationSchema } from "../core/pb/todopia/sync/v1/sync_pb";
import { rebase, type Entity, type Mutation } from "../sync";

// Generic inversion (spec M1c §2.3, ADR 0004): the inverse of a step is computed from the visible
// pre-image of the entities it touches, walking the mutations in order over a scratch overlay
// advanced with the sync layer's pure `rebase`. Inverses carry an empty `clientMutId`: the runner
// gives every mutation a fresh identity when it applies a step.

/** The visible state just before the step (the runner reads the engine's maps). */
export interface PreImage {
  task(id: string): Task | undefined;
  list(id: string): List | undefined;
  tag(id: string): Tag | undefined;
  taskTag(id: string): TaskTag | undefined;
  userSettings(id: string): UserSettings | undefined;
  /** A goal whatever its state, trashed included (a RESTORE's pre-image). */
  goal(id: string): Goal | undefined;
  goalCheckin(id: string): GoalCheckin | undefined;
  lifeRecord(id: string): LifeRecord | undefined;
}

/**
 * Client-settable fields on CREATE (mirror of `server/internal/sync/entity/{task,list,tag,task_tag,goal,goal_checkin}.go`).
 * Everything else is server-owned and never sent: task `id, workspace_id, completed_at,
 * created_at, updated_at, deleted_at, trash_batch_id`; list and tag the same without
 * `completed_at`; link `id, workspace_id, created_at, updated_at`.
 */
export const TASK_CREATE_FIELDS: readonly string[] = [
  "list_id",
  "parent_task_id",
  "title",
  "description_md",
  "status",
  "priority",
  "sort_key",
  "schedule_kind",
  "start_date",
  "end_date",
  "start_at",
  "end_at",
  "tz",
  "rrule",
  "repeat_mode",
  "exdates",
  "reminders",
  "header_sort_key",
  "cover",
  "goal_id",
  "goal_sort_key",
  "pinned",
];
export const LIST_CREATE_FIELDS: readonly string[] = [
  "parent_id",
  "name",
  "color",
  "emoji",
  "sort_key",
  "kind",
];
export const TAG_CREATE_FIELDS: readonly string[] = ["name", "color", "sort_key"];
export const TASK_TAG_CREATE_FIELDS: readonly string[] = ["task_id", "tag_id"];
export const GOAL_CREATE_FIELDS: readonly string[] = [
  "title",
  "color",
  "unit",
  "prefix",
  "start_value",
  "start_date",
  "target_value",
  "deadline",
  "milestones",
  "sort_key",
  "measure",
  "why",
  "area",
];
/** `collection` and `key` are create-only; an UPDATE masks `data` (ADR 0096). */
export const LIFE_RECORD_CREATE_FIELDS: readonly string[] = ["collection", "key", "data"];
/** `goal_id` is create-only: an UPDATE never masks it, and a check-in's UPDATE inverts with its forward mask (`value`). */
export const GOAL_CHECKIN_CREATE_FIELDS: readonly string[] = ["goal_id", "date", "value", "source"];

interface KindInfo {
  schema: DescMessage;
  arm: NonNullable<Mutation["patch"]["case"]>;
  createFields: readonly string[];
  /** Links (ADR 0007) have no trash state and are immutable: only CREATE and PURGE invert. */
  link: boolean;
  /**
   * Trashed and restored only with another row's batch (a goal's check-in, ADR 0069): the server refuses a DELETE or
   * RESTORE of it (INVALID), so neither has an inverse.
   */
  batchOnly?: true;
  read(pre: PreImage, id: string): Entity | undefined;
}

/**
 * The kinds the runner inverts; a mutation of any other kind has no inverse. An attachment's CREATE
 * is no undo step (M5d A22: `attachment.create` is `undo: false`): undoing the description edit drops
 * the reference instead, and the row is purged once nothing refers to it.
 */
const INVERTIBLE: ReadonlyMap<EntityKind, KindInfo> = new Map<EntityKind, KindInfo>([
  [
    EntityKind.TASK,
    { schema: TaskSchema, arm: "task", createFields: TASK_CREATE_FIELDS, link: false, read: (p, i) => p.task(i) },
  ],
  [
    EntityKind.LIST,
    { schema: ListSchema, arm: "list", createFields: LIST_CREATE_FIELDS, link: false, read: (p, i) => p.list(i) },
  ],
  [
    EntityKind.TAG,
    { schema: TagSchema, arm: "tag", createFields: TAG_CREATE_FIELDS, link: false, read: (p, i) => p.tag(i) },
  ],
  [
    EntityKind.TASK_TAG,
    {
      schema: TaskTagSchema,
      arm: "taskTag",
      createFields: TASK_TAG_CREATE_FIELDS,
      link: true,
      read: (p, i) => p.taskTag(i),
    },
  ],
  [
    EntityKind.GOAL,
    { schema: GoalSchema, arm: "goal", createFields: GOAL_CREATE_FIELDS, link: false, read: (p, i) => p.goal(i) },
  ],
  [
    EntityKind.GOAL_CHECKIN,
    {
      schema: GoalCheckinSchema,
      arm: "goalCheckin",
      createFields: GOAL_CHECKIN_CREATE_FIELDS,
      link: false,
      batchOnly: true,
      read: (p, i) => p.goalCheckin(i),
    },
  ],
  // No trash for a life record: only CREATE, UPDATE and PURGE have an inverse.
  [
    EntityKind.LIFE_RECORD,
    { schema: LifeRecordSchema, arm: "lifeRecord", createFields: LIFE_RECORD_CREATE_FIELDS, link: false, batchOnly: true, read: (p, i) => p.lifeRecord(i) },
  ],
  // The server only accepts an UPDATE of a settings row (create and delete are INVALID), so no
  // create fields; the runner never records an undo step for it (ADR 0011).
  [
    EntityKind.USER_SETTINGS,
    {
      schema: UserSettingsSchema,
      arm: "userSettings",
      createFields: [],
      link: false,
      read: (p, i) => p.userSettings(i),
    },
  ],
]);

// snake_case mask path -> camelCase property, derived from the schema (never hand-written).
const localNames = new WeakMap<DescMessage, Map<string, string>>();
function localName(schema: DescMessage, path: string): string | undefined {
  let m = localNames.get(schema);
  if (!m) {
    m = new Map(schema.fields.map((f) => [f.name, f.localName]));
    localNames.set(schema, m);
  }
  return m.get(path);
}

/** A patch of `k`'s kind with only `id` and `p`'s values of `paths` (unset stays unset). */
function patchFrom(k: KindInfo, p: Entity, paths: readonly string[]): Mutation["patch"] {
  const value = create(k.schema, { id: p.id }) as unknown as Record<string, unknown>;
  const src = p as unknown as Record<string, unknown>;
  for (const path of paths) {
    const field = localName(k.schema, path);
    // `p` is a private clone (see invertStep), so its sub-messages are not shared with the store.
    if (field !== undefined) value[field] = src[field];
  }
  return { case: k.arm, value } as Mutation["patch"];
}

/** A trashable entity (only after `k.link` was checked: a link has no trash fields). */
const trashable = (p: Entity) => p as List | Task | Tag | Goal | GoalCheckin;

function invertOne(k: KindInfo, m: Mutation, p: Entity | undefined): Mutation | undefined {
  const base = { clientMutId: "", id: m.id, entity: m.entity };
  switch (m.op) {
    case Op.CREATE:
      // A link id is deterministic and its CREATE idempotent (ADR 0007): over an existing link
      // it changes nothing, and a PURGE would remove a link the user had before the step.
      if (k.link && p) return undefined;
      return create(MutationSchema, { ...base, op: Op.PURGE });
    case Op.PURGE: {
      if (!p) return undefined;
      // The server reads only masked fields on create; a done task's `completed_at` is set
      // again by its Normalize.
      return create(MutationSchema, {
        ...base,
        op: Op.CREATE,
        patch: patchFrom(k, p, k.createFields),
        mask: { paths: [...k.createFields] },
      });
    }
    case Op.UPDATE: {
      if (k.link || !p || trashable(p).deletedAt || !m.mask) return undefined;
      return create(MutationSchema, {
        ...base,
        op: Op.UPDATE,
        patch: patchFrom(k, p, m.mask.paths),
        mask: { paths: [...m.mask.paths] },
      });
    }
    case Op.DELETE:
      if (k.link || k.batchOnly || !p || trashable(p).deletedAt) return undefined;
      return create(MutationSchema, { ...base, op: Op.RESTORE, trashBatchId: m.trashBatchId });
    case Op.RESTORE:
      if (k.link || k.batchOnly || !p || !trashable(p).deletedAt || trashable(p).trashBatchId !== m.trashBatchId) {
        return undefined;
      }
      return create(MutationSchema, { ...base, op: Op.DELETE, trashBatchId: m.trashBatchId });
    default:
      return undefined;
  }
}

/**
 * The inverse of one step, in reverse order. Each mutation is inverted against the overlay
 * (pre-image plus the step's earlier mutations; a row trashed in a batch an earlier RESTORE of the
 * step brought back reads as restored); a mutation without an inverse (missing target,
 * UPDATE/DELETE of a trashed entity, RESTORE of a live one or of another batch, anything but
 * CREATE/PURGE of a link, an unknown kind) contributes none.
 * `muts` must already carry their final `trashBatchId`s: a DELETE's inverse RESTOREs that batch.
 */
export function invertStep(muts: readonly Mutation[], pre: PreImage): Mutation[] {
  const overlay = new Map<string, Entity | undefined>();
  const inverses: Mutation[] = [];
  // A RESTORE brings its whole batch back (ADR 0016): the batch id -> that RESTORE, so a later
  // mutation of another row of the batch sees it live and gets its inverse (M5a: `restoreStep`'s
  // backlog UPDATEs of the restored subtree).
  const restored = new Map<string, Mutation>();
  for (const m of muts) {
    const k = INVERTIBLE.get(m.entity);
    if (!k) continue;
    const key = `${m.entity}:${m.id}`;
    // `rebase(x, [])` is a fresh clone: the overlay never aliases the visible store.
    let p = overlay.has(key) ? overlay.get(key) : rebase(k.read(pre, m.id), []);
    const batch = p && !k.link ? trashable(p).deletedAt && restored.get(trashable(p).trashBatchId) : undefined;
    if (batch) p = rebase(p, [batch]);
    const inv = invertOne(k, m, p);
    if (inv) inverses.push(inv);
    if (inv && m.op === Op.RESTORE && m.trashBatchId !== "") restored.set(m.trashBatchId, m);
    overlay.set(key, rebase(p, [m]));
  }
  return inverses.reverse();
}
