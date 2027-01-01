import type { DescMessage } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import {
  AttachmentSchema,
  CalendarAccountSchema,
  EntitlementSchema,
  EntityKind,
  ExternalCalendarSchema,
  ExternalEventSchema,
  GoalCheckinSchema,
  GoalSchema,
  LifeRecordSchema,
  ListSchema,
  Op,
  TagSchema,
  TaskSchema,
  TaskTagSchema,
  UserSettingsSchema,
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
import { uuidv7Time } from "../core/id";
import type { Mutation } from "../core/pb/todopia/sync/v1/sync_pb";

export type Entity = List | Task | Tag | Goal | GoalCheckin | LifeRecord | TaskTag | UserSettings | Attachment | CalendarAccount | ExternalCalendar | ExternalEvent | Entitlement;
/** Entity kind name: the IndexedDB `kind` and the stored kind set (`kinds:<ws>`). */
export type Kind =
  | "list"
  | "task"
  | "tag"
  | "goal"
  | "goal_checkin"
  | "life_record"
  | "task_tag"
  | "user_settings"
  | "attachment"
  | "calendar_account"
  | "external_calendar"
  | "external_event"
  | "entitlement";

interface KindInfo {
  entity: EntityKind;
  schema: DescMessage;
  /** The `oneof` case of `Mutation.patch` and `Change.row` (matched by message name). */
  arm: NonNullable<Mutation["patch"]["case"]>;
  /** The server rejects a client UPDATE of a row of this kind (a link, an attachment): rebase leaves it unchanged. */
  immutable?: true;
}

/** Every entity kind this build understands. */
export const KINDS: Readonly<Record<Kind, KindInfo>> = {
  list: { entity: EntityKind.LIST, schema: ListSchema, arm: "list" },
  task: { entity: EntityKind.TASK, schema: TaskSchema, arm: "task" },
  tag: { entity: EntityKind.TAG, schema: TagSchema, arm: "tag" },
  // Goals (ADR 0069): a goal is trashable like a tag; a check-in is CREATEd, UPDATEd (its value) and PURGEd by a client,
  // and trashed and restored only with its goal's batch (see `ownTrashOp`).
  goal: { entity: EntityKind.GOAL, schema: GoalSchema, arm: "goal" },
  goal_checkin: { entity: EntityKind.GOAL_CHECKIN, schema: GoalCheckinSchema, arm: "goalCheckin" },
  // The life pages' records (ADR 0096): a client CREATEs, UPDATEs (`data`) and PURGEs one; there is no trash for it.
  life_record: { entity: EntityKind.LIFE_RECORD, schema: LifeRecordSchema, arm: "lifeRecord" },
  task_tag: { entity: EntityKind.TASK_TAG, schema: TaskTagSchema, arm: "taskTag", immutable: true },
  user_settings: { entity: EntityKind.USER_SETTINGS, schema: UserSettingsSchema, arm: "userSettings" },
  // A client only CREATEs an attachment; every other field is the server's (M5d, ADR 0022).
  attachment: { entity: EntityKind.ATTACHMENT, schema: AttachmentSchema, arm: "attachment", immutable: true },
  // External calendars (ADR 0045): the server writes them all; a client only UPDATEs a calendar's
  // `hidden` and `color`, so an account and an event are immutable for it.
  calendar_account: { entity: EntityKind.CALENDAR_ACCOUNT, schema: CalendarAccountSchema, arm: "calendarAccount", immutable: true },
  external_calendar: { entity: EntityKind.EXTERNAL_CALENDAR, schema: ExternalCalendarSchema, arm: "externalCalendar" },
  external_event: { entity: EntityKind.EXTERNAL_EVENT, schema: ExternalEventSchema, arm: "externalEvent", immutable: true },
  // The account's access (ADR 0064): one row per account, written only by the server; every client mutation of it is
  // refused (FORBIDDEN).
  entitlement: { entity: EntityKind.ENTITLEMENT, schema: EntitlementSchema, arm: "entitlement", immutable: true },
};

const byTypeName = new Map(Object.entries(KINDS).map(([k, i]) => [i.schema.typeName, k as Kind]));
const byEntity = new Map(Object.entries(KINDS).map(([k, i]) => [i.entity, k as Kind]));

export function kindOf(e: Entity): Kind {
  return byTypeName.get(e.$typeName)!;
}

/** The kind of a wire `EntityKind`; undefined for one this build does not know. */
export function kindOfEntity(e: EntityKind): Kind | undefined {
  return byEntity.get(e);
}

function schemaOf(e: Entity): DescMessage {
  return KINDS[kindOf(e)].schema;
}

function cloneVal(v: unknown): unknown {
  if (typeof v !== "object" || v === null) return v;
  if (v instanceof Uint8Array) return v.slice();
  if (Array.isArray(v)) return v.map(cloneVal);
  const out: Record<string, unknown> = {};
  for (const k in v as Record<string, unknown>) {
    if (Object.hasOwn(v, k)) out[k] = cloneVal((v as Record<string, unknown>)[k]);
  }
  return out;
}

function cloneEntity<T extends Entity>(e: T): T {
  return cloneVal(e) as T;
}

// Link rows (task_tag, ADR 0007) and attachments (ADR 0022) have no trash fields and are immutable
// for a client: the server rejects an UPDATE, DELETE or RESTORE of one (INVALID), so rebase skips
// them (`KINDS[..].immutable`; an attachment's server-written changes arrive as rows). A
// settings row has no trash fields either (DELETE and RESTORE are no-ops) but accepts UPDATE.
const immutable = (e: Entity): boolean => KINDS[kindOf(e)].immutable === true;
const trashable = (e: Entity): e is List | Task | Tag | Goal | GoalCheckin => schemaOf(e).field.deletedAt !== undefined;
const trashed = (e: Entity): boolean => trashable(e) && e.deletedAt !== undefined;
// A goal's check-in has trash fields but goes to the trash and back only with its goal's batch (the server's change
// rows; the visible state of a batch RESTORE or PURGE named by the goal): the server refuses a DELETE or RESTORE of a
// check-in itself (INVALID), so rebase never applies one.
const ownTrashOp = (m: Mutation): boolean => m.entity !== EntityKind.GOAL_CHECKIN;

// snake_case proto field name -> camelCase property, derived from the schema (never hand-written).
const localNames = new WeakMap<DescMessage, Map<string, string>>();
function localName(schema: DescMessage, protoName: string): string | undefined {
  let m = localNames.get(schema);
  if (!m) {
    m = new Map(schema.fields.map((f) => [f.name, f.localName]));
    localNames.set(schema, m);
  }
  return m.get(protoName);
}

function applyMask(cur: Entity, patch: Entity, paths: readonly string[]): void {
  if (cur.$typeName !== patch.$typeName) return;
  const schema = schemaOf(cur);
  const src = patch as unknown as Record<string, unknown>;
  const dst = cur as unknown as Record<string, unknown>;
  for (const path of paths) {
    const field = localName(schema, path);
    if (field === undefined) continue; // unknown (or nested) path: the server is the authority
    const val = src[field];
    if (val === undefined) delete dst[field];
    else dst[field] = cloneVal(val);
  }
}

function patchOf(m: Mutation): Entity | undefined {
  // `mutate` accepts only a patch of the mutation's kind, and only kinds of `KINDS` reach rebase.
  return m.patch.value;
}

function deleteTime(m: Mutation, fallback: Date): Date {
  const ms = uuidv7Time(m.clientMutId);
  return ms === undefined ? fallback : new Date(ms);
}

/**
 * Pure: the visible state of one entity = confirmed row with the pending mutations applied in
 * order. Always returns a fresh object (or undefined); inputs are never mutated or aliased.
 * Deterministic: a pending DELETE stamps `deletedAt` with the time embedded in its UUIDv7
 * `clientMutId` (i.e. when `mutate` ran), so repeated recomputes are stable. `fallback` is used
 * only for ids that are not UUIDv7.
 */
export function rebase(
  confirmed: Entity | undefined,
  pending: readonly Mutation[],
  fallback: Date = new Date(0),
): Entity | undefined {
  // Fast path: find the last op that replaces or clears `cur` (`PURGE`, or `CREATE` with a patch),
  // so we never deep-clone `confirmed` only to discard it (e.g. a 1 000-row batch PURGE).
  let start = 0;
  let cur: Entity | undefined;
  for (let i = pending.length - 1; i >= 0; i--) {
    const m = pending[i]!;
    if (m.op === Op.PURGE) {
      start = i + 1;
      break;
    }
    if (m.op === Op.CREATE && patchOf(m)) {
      start = i;
      break;
    }
  }
  if (start === 0) cur = confirmed ? cloneEntity(confirmed) : undefined;
  for (let i = start; i < pending.length; i++) {
    const m = pending[i]!;
    switch (m.op) {
      case Op.CREATE: {
        const p = patchOf(m);
        if (p) cur = cloneEntity(p);
        break;
      }
      case Op.UPDATE: {
        const p = patchOf(m);
        // The server rejects UPDATE of a trashed entity (DELETED) and of a link (INVALID); mirror that.
        if (cur && !immutable(cur) && !trashed(cur) && p && m.mask) applyMask(cur, p, m.mask.paths);
        break;
      }
      case Op.DELETE:
        if (cur && trashable(cur) && ownTrashOp(m) && !cur.deletedAt) {
          cur.deletedAt = timestampFromDate(deleteTime(m, fallback));
          cur.trashBatchId = m.trashBatchId;
        }
        break;
      case Op.RESTORE:
        if (cur && trashable(cur) && ownTrashOp(m) && cur.deletedAt && cur.trashBatchId === m.trashBatchId) {
          cur.deletedAt = undefined;
          cur.trashBatchId = "";
        }
        break;
      case Op.PURGE:
        cur = undefined;
        break;
    }
  }
  return cur;
}
