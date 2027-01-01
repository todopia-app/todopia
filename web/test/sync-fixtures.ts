import { create } from "@bufbuild/protobuf";
import { timestampFromMs } from "@bufbuild/protobuf/wkt";
import {
  AttachmentKind,
  AttachmentSchema,
  CalendarAccountSchema,
  CalendarAccountState,
  CalendarLoadState,
  CalendarProvider,
  CheckinSource,
  CoverSource,
  EntitlementSchema,
  EntityKind,
  EventKind,
  EventResponse,
  ExternalCalendarSchema,
  ExternalEventSchema,
  GoalCheckinSchema,
  GoalSchema,
  LifeRecordSchema,
  ListSchema,
  Op,
  Plan,
  RepeatMode,
  ScheduleKind,
  TaskStatus,
  TagSchema,
  TaskCoverSchema,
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
  type Reminder as PbReminder,
  type Tag,
  type Task,
  type TaskCover,
  type TaskTag,
  type UserSettings,
} from "../src/lib/core/pb/todopia/sync/v1/entities_pb";
import { MutationSchema, type Mutation } from "../src/lib/core/pb/todopia/sync/v1/sync_pb";
import { timestampOf } from "../src/lib/core/time";
import { toPb, type Reminder } from "../src/lib/model/reminders";
import type { Schedule } from "../src/lib/model/schedule";

// Test helpers shared by the sync tests.

type Init<T> = Omit<Partial<T>, "$typeName" | "$unknown">;

export function list(id: string, over: Init<List> = {}): List {
  return create(ListSchema, { id, workspaceId: "w", name: id, sortKey: "a", ...over });
}

export function task(id: string, over: Init<Task> = {}): Task {
  return create(TaskSchema, { id, workspaceId: "w", listId: "l1", title: id, sortKey: "a", ...over });
}

/**
 * An Unsplash cover (task cover spec): `ref` is a local path, never an images.unsplash.com URL (a test
 * must not reach the network); `over` overrides any field.
 */
export function cover(over: Init<TaskCover> = {}): TaskCover {
  return create(TaskCoverSchema, {
    source: CoverSource.UNSPLASH,
    ref: "/fixtures/cover.jpg?ixid=fixture",
    color: "#3a6ea5",
    focusX: 50,
    focusY: 50,
    photoId: "fixture",
    authorName: "Ada Lovelace",
    authorUsername: "ada",
    ...over,
  });
}

/** A task with `cover(...)`; `over` overrides any task field. */
export function covered(id: string, over: Init<Task> = {}, coverOver: Init<TaskCover> = {}): Task {
  return task(id, { cover: cover(coverOver), ...over });
}

/**
 * A repeating task (M5b): to do, `rrule` in due mode on `schedule` — a `Schedule`, or an ISO date for a
 * one-day all-day schedule; `extra` overrides any field (`repeatMode`, `exdates`, ...).
 */
export function repeating(id: string, rrule: string, schedule: Schedule | string, extra: Init<Task> = {}): Task {
  const s: Schedule = typeof schedule === "string" ? { kind: "allDay", start: schedule, end: schedule } : schedule;
  const when: Init<Task> =
    s.kind === "allDay"
      ? { scheduleKind: ScheduleKind.ALL_DAY, startDate: s.start, endDate: s.end }
      : s.kind === "timed"
        ? { scheduleKind: ScheduleKind.TIMED, startAt: timestampOf(s.startAt), endAt: timestampOf(s.endAt), tz: s.tz }
        : { scheduleKind: ScheduleKind.NONE };
  return task(id, { status: TaskStatus.TODO, rrule, repeatMode: RepeatMode.DUE, ...when, ...extra });
}

export function tag(id: string, over: Init<Tag> = {}): Tag {
  return create(TagSchema, { id, workspaceId: "w", name: id, sortKey: "a", ...over });
}

/** A goal (goals spec §4.1): 0 → 100 from 2026-12-01, blue, no deadline, unless `over` says otherwise. */
export function goal(id: string, over: Init<Goal> = {}): Goal {
  return create(GoalSchema, { id, workspaceId: "w", title: id, color: "blue", startValue: 0, startDate: "2026-12-01", targetValue: 100, sortKey: "a", ...over });
}

/** A check-in of `goalId` (goals spec §4.2): 10 on 2026-12-10, logged by hand, unless `over` says otherwise. */
export function goalCheckin(id: string, goalId: string, over: Init<GoalCheckin> = {}): GoalCheckin {
  return create(GoalCheckinSchema, { id, workspaceId: "w", goalId, date: "2026-12-10", value: 10, source: CheckinSource.MANUAL, ...over });
}

/** A record of the life pages (ADR 0096): `data` as an object is written as its JSON, a text as it is. */
export function lifeRecord(id: string, collection: string, key: string, data: object | string, over: Init<LifeRecord> = {}): LifeRecord {
  return create(LifeRecordSchema, { id, workspaceId: "w", collection, key, data: typeof data === "string" ? data : JSON.stringify(data), ...over });
}

/** A link row; tests use readable ids (the server derives the real id from the pair). */
export function taskTag(taskId: string, tagId: string, over: Init<TaskTag> = {}): TaskTag {
  return create(TaskTagSchema, { id: `${taskId}:${tagId}`, workspaceId: "w", taskId, tagId, ...over });
}

/** An attachment row (M5d); `sizeBytes` is a bigint like the wire's, a pending client CREATE has no `createdAt`. */
export function attachment(id: string, over: Init<Attachment> = {}): Attachment {
  return create(AttachmentSchema, { id, workspaceId: "w", taskId: "t1", kind: AttachmentKind.FILE, name: id, mime: "application/octet-stream", sizeBytes: 1n, ...over });
}

/** A connected Google account (ADR 0045); the server writes every field. */
export function calendarAccount(id: string, over: Init<CalendarAccount> = {}): CalendarAccount {
  return create(CalendarAccountSchema, { id, workspaceId: "w", userId: "u1", provider: CalendarProvider.GOOGLE, email: `${id}@example.com`, state: CalendarAccountState.OK, ...over });
}

/** An external calendar of account `a1`, shown and loaded unless `over` says otherwise. */
export function externalCalendar(id: string, over: Init<ExternalCalendar> = {}): ExternalCalendar {
  return create(ExternalCalendarSchema, { id, workspaceId: "w", accountId: "a1", name: id, color: "blue", loadState: CalendarLoadState.LOADED, sortKey: "a", ...over });
}

/** An event of calendar `c1`: timed when `over` sets `startAt`, else whatever `over` gives (no schedule). */
export function externalEvent(id: string, over: Init<ExternalEvent> = {}): ExternalEvent {
  return create(ExternalEventSchema, { id, workspaceId: "w", calendarId: "c1", title: id, response: EventResponse.NONE, kind: EventKind.DEFAULT, ...over });
}

/**
 * The account's entitlement (ADR 0064): one row per account, id = the user id, written only by the server; a trial
 * unless `over` says otherwise, with no end unless `over` sets `accessUntil`.
 */
export function entitlement(over: Init<Entitlement> = {}): Entitlement {
  return create(EntitlementSchema, { id: "u1", workspaceId: "w", userId: "u1", plan: Plan.TRIAL, ...over });
}

/** A reminder by its code (M5c): `"b15"` → 15 min before, `"d1m540"` → the day before at 09:00. */
export function reminder(code: string): Reminder {
  const b = /^b(\d+)$/.exec(code);
  if (b) return { kind: "timed", beforeMin: Number(b[1]) };
  const d = /^d(\d+)m(\d+)$/.exec(code);
  if (d) return { kind: "allDay", daysBefore: Number(d[1]), minute: Number(d[2]) };
  throw new Error(`not a reminder code: ${code}`);
}

/** The pb list of reminders given by their codes, for a task's `reminders` or a settings default. */
export function reminders(...codes: string[]): PbReminder[] {
  return toPb(codes.map(reminder));
}

/** A settings row; M5c's fields as pb (`defaultRemindersTimed: reminders("b15")`, `timezone`). */
export function settings(id: string, userId: string, over: Init<UserSettings> = {}): UserSettings {
  return create(UserSettingsSchema, { id, workspaceId: "w", userId, defaultDurationMin: 60, ...over });
}

/**
 * A mutation. The patch picks the kind; without a patch it is a task unless `entity` says
 * otherwise (e.g. a PURGE of a link).
 */
export function mut(
  clientMutId: string,
  op: Op,
  id: string,
  over: {
    task?: Init<Task>;
    list?: Init<List>;
    tag?: Init<Tag>;
    goal?: Init<Goal>;
    goalCheckin?: Init<GoalCheckin>;
    lifeRecord?: Init<LifeRecord>;
    taskTag?: Init<TaskTag>;
    settings?: Init<UserSettings>;
    attachment?: Init<Attachment>;
    externalCalendar?: Init<ExternalCalendar>;
    entity?: EntityKind;
    paths?: string[];
    trashBatchId?: string;
  } = {},
): Mutation {
  const base = {
    clientMutId,
    id,
    op,
    trashBatchId: over.trashBatchId ?? "",
    mask: over.paths ? { paths: over.paths } : undefined,
  };
  if (over.list) {
    return create(MutationSchema, {
      ...base,
      entity: EntityKind.LIST,
      patch: { case: "list", value: list(id, over.list) },
    });
  }
  if (over.tag) {
    return create(MutationSchema, {
      ...base,
      entity: EntityKind.TAG,
      patch: { case: "tag", value: tag(id, over.tag) },
    });
  }
  if (over.goal) {
    return create(MutationSchema, { ...base, entity: EntityKind.GOAL, patch: { case: "goal", value: goal(id, over.goal) } });
  }
  if (over.goalCheckin) {
    const value = create(GoalCheckinSchema, { id, workspaceId: "w", ...over.goalCheckin });
    return create(MutationSchema, { ...base, entity: EntityKind.GOAL_CHECKIN, patch: { case: "goalCheckin", value } });
  }
  if (over.lifeRecord) {
    const value = create(LifeRecordSchema, { id, workspaceId: "w", ...over.lifeRecord });
    return create(MutationSchema, { ...base, entity: EntityKind.LIFE_RECORD, patch: { case: "lifeRecord", value } });
  }
  if (over.taskTag) {
    const value = create(TaskTagSchema, { id, workspaceId: "w", ...over.taskTag });
    return create(MutationSchema, { ...base, entity: EntityKind.TASK_TAG, patch: { case: "taskTag", value } });
  }
  if (over.settings) {
    const value = create(UserSettingsSchema, { id, workspaceId: "w", ...over.settings });
    return create(MutationSchema, { ...base, entity: EntityKind.USER_SETTINGS, patch: { case: "userSettings", value } });
  }
  if (over.externalCalendar) {
    const value = create(ExternalCalendarSchema, { id, workspaceId: "w", ...over.externalCalendar });
    return create(MutationSchema, { ...base, entity: EntityKind.EXTERNAL_CALENDAR, patch: { case: "externalCalendar", value } });
  }
  if (over.attachment) {
    return create(MutationSchema, { ...base, entity: EntityKind.ATTACHMENT, patch: { case: "attachment", value: attachment(id, over.attachment) } });
  }
  return create(MutationSchema, {
    ...base,
    entity: over.entity ?? EntityKind.TASK,
    patch: over.task ? { case: "task", value: task(id, over.task) } : { case: undefined },
  });
}

export const ts = (ms: number) => timestampFromMs(ms);
