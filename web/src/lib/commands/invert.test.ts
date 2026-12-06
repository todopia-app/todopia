import { describe, expect, it } from "vitest";
import {
  EntityKind,
  ListKind,
  Op,
  RepeatMode,
  ScheduleKind,
  TaskStatus,
  type List,
  type Tag,
  type Task,
  type TaskTag,
  type UserSettings,
} from "../core/pb/todopia/sync/v1/entities_pb";
import type { Mutation } from "../sync";
import {
  LIST_CREATE_FIELDS,
  TAG_CREATE_FIELDS,
  TASK_CREATE_FIELDS,
  TASK_TAG_CREATE_FIELDS,
  invertStep,
  type PreImage,
} from "./invert";
import { cover, covered, list, mut, reminders, settings, tag, task, taskTag, ts } from "../../../test/sync-fixtures";

const TASK_OWNED = [
  "id",
  "workspace_id",
  "completed_at",
  "created_at",
  "updated_at",
  "deleted_at",
  "trash_batch_id",
];
const LIST_OWNED = TASK_OWNED.filter((f) => f !== "completed_at");

// UUIDv7-shaped client mutation ids (rebase stamps a DELETE with the embedded time).
const M1 = "018f0000-0000-7000-8000-000000000001";
const M2 = "018f0000-0000-7000-8000-000000000002";

function pre(tasks: Task[] = [], lists: List[] = [], tags: Tag[] = [], links: TaskTag[] = [], rows: UserSettings[] = []): PreImage {
  const t = new Map(tasks.map((x) => [x.id, x]));
  const l = new Map(lists.map((x) => [x.id, x]));
  const g = new Map(tags.map((x) => [x.id, x]));
  const k = new Map(links.map((x) => [x.id, x]));
  const u = new Map(rows.map((x) => [x.id, x]));
  return { task: (id) => t.get(id), list: (id) => l.get(id), tag: (id) => g.get(id), taskTag: (id) => k.get(id), userSettings: (id) => u.get(id) };
}

const patchTask = (m: Mutation) => {
  expect(m.patch.case).toBe("task");
  return m.patch.value as Task;
};

describe("create-field lists", () => {
  it("mirror the server's client-settable CREATE fields", () => {
    expect(TASK_CREATE_FIELDS).toEqual([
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
    ]);
    expect(LIST_CREATE_FIELDS).toEqual(["parent_id", "name", "color", "emoji", "sort_key", "kind"]);
    // Mirror of `server/internal/sync/entity/{tag,task_tag}.go`.
    expect(TAG_CREATE_FIELDS).toEqual(["name", "color", "sort_key"]);
    expect(TASK_TAG_CREATE_FIELDS).toEqual(["task_id", "tag_id"]);
  });
});

describe("invertStep", () => {
  it("CREATE → PURGE of the same id", () => {
    const inv = invertStep([mut(M1, Op.CREATE, "t1", { task: {}, paths: ["title"] })], pre());
    expect(inv).toHaveLength(1);
    expect(inv[0]).toMatchObject({ op: Op.PURGE, id: "t1", entity: EntityKind.TASK });
    expect(inv[0]!.clientMutId).toBe("");
    expect(inv[0]!.patch.case).toBeUndefined();
  });

  it("PURGE of a done task → CREATE of every client-settable field, no server-owned one", () => {
    const p = task("t1", {
      listId: "l1",
      parentTaskId: "t0",
      title: "Done thing",
      descriptionMd: "notes",
      status: TaskStatus.DONE,
      priority: 2,
      sortKey: "b",
      scheduleKind: ScheduleKind.TIMED,
      startAt: ts(1_000),
      endAt: ts(2_000),
      tz: "Europe/Sofia",
      completedAt: ts(3_000),
      createdAt: ts(500),
      updatedAt: ts(3_000),
    });
    const inv = invertStep([mut(M1, Op.PURGE, "t1")], pre([p]));
    expect(inv).toHaveLength(1);
    const c = inv[0]!;
    expect(c).toMatchObject({ op: Op.CREATE, id: "t1", entity: EntityKind.TASK, clientMutId: "" });
    expect(c.mask?.paths).toEqual(TASK_CREATE_FIELDS);
    for (const owned of TASK_OWNED) expect(c.mask?.paths).not.toContain(owned);
    const v = patchTask(c);
    expect(v).toMatchObject({
      id: "t1",
      listId: "l1",
      parentTaskId: "t0",
      title: "Done thing",
      descriptionMd: "notes",
      status: TaskStatus.DONE,
      priority: 2,
      sortKey: "b",
      scheduleKind: ScheduleKind.TIMED,
      tz: "Europe/Sofia",
      startDate: "",
      endDate: "",
    });
    expect(v.startAt).toEqual(ts(1_000));
    expect(v.endAt).toEqual(ts(2_000));
    expect(v.workspaceId).toBe("");
    expect(v.completedAt).toBeUndefined();
    expect(v.createdAt).toBeUndefined();
    expect(v.updatedAt).toBeUndefined();
    expect(v.deletedAt).toBeUndefined();
    expect(v.trashBatchId).toBe("");
    // The inverse never aliases the pre-image.
    expect(v.startAt).not.toBe(p.startAt);
  });

  it("a CREATE carrying the repeat fields inverts to PURGE, and that PURGE back to a CREATE of them (M5b)", () => {
    const fields = {
      listId: "l1",
      title: "Stand-up",
      status: TaskStatus.TODO,
      sortKey: "b",
      scheduleKind: ScheduleKind.ALL_DAY,
      startDate: "2026-11-16",
      endDate: "2026-11-16",
      rrule: "FREQ=WEEKLY;BYDAY=MO",
      repeatMode: RepeatMode.COMPLETION,
      exdates: ["2026-11-23"],
    };
    const created = mut(M1, Op.CREATE, "t1", { task: fields, paths: [...TASK_CREATE_FIELDS] });
    expect(invertStep([created], pre())).toMatchObject([{ op: Op.PURGE, id: "t1" }]);
    const c = invertStep([mut(M2, Op.PURGE, "t1")], pre([task("t1", fields)]))[0]!;
    expect(c).toMatchObject({ op: Op.CREATE, id: "t1" });
    expect(c.mask?.paths).toEqual([...TASK_CREATE_FIELDS]);
    expect(patchTask(c)).toMatchObject({ rrule: "FREQ=WEEKLY;BYDAY=MO", repeatMode: RepeatMode.COMPLETION, exdates: ["2026-11-23"] });
  });

  it("PURGE of a covered task → CREATE carrying the cover, and a cover change inverts to the previous one or none (task cover)", () => {
    const before = covered("t1", { listId: "l1" }, { photoId: "old" });
    const c = invertStep([mut(M1, Op.PURGE, "t1")], pre([before]))[0]!;
    expect(c.mask?.paths).toContain("cover");
    expect(patchTask(c).cover).toEqual(before.cover);
    expect(patchTask(c).cover).not.toBe(before.cover);
    const set = mut(M1, Op.UPDATE, "t1", { task: { cover: cover({ photoId: "new" }) }, paths: ["cover"] });
    const back = invertStep([set], pre([before]))[0]!;
    expect(back.mask?.paths).toEqual(["cover"]);
    expect(patchTask(back).cover?.photoId).toBe("old");
    const none = invertStep([set], pre([task("t1")]))[0]!;
    expect(none.mask?.paths).toEqual(["cover"]);
    expect(patchTask(none).cover).toBeUndefined();
  });

  it("a CREATE carrying reminders inverts to PURGE, and that PURGE back to a CREATE of them (M5c)", () => {
    const fields = {
      listId: "l1",
      title: "Stand-up",
      status: TaskStatus.TODO,
      sortKey: "b",
      scheduleKind: ScheduleKind.ALL_DAY,
      startDate: "2026-11-16",
      endDate: "2026-11-16",
      reminders: reminders("d1m540", "d0m540"),
    };
    const created = mut(M1, Op.CREATE, "t1", { task: fields, paths: [...TASK_CREATE_FIELDS] });
    expect(invertStep([created], pre())).toMatchObject([{ op: Op.PURGE, id: "t1" }]);
    const p = task("t1", fields);
    const c = invertStep([mut(M2, Op.PURGE, "t1")], pre([p]))[0]!;
    expect(c.mask?.paths).toContain("reminders");
    expect(patchTask(c).reminders).toEqual(reminders("d1m540", "d0m540"));
    // The inverse never aliases the pre-image's list.
    expect(patchTask(c).reminders).not.toBe(p.reminders);
  });

  it("PURGE of a task made on this device (repeat mode unset) → CREATE masking the unset mode (the server reads it as due)", () => {
    const c = invertStep([mut(M1, Op.PURGE, "t1")], pre([task("t1", { repeatMode: RepeatMode.UNSPECIFIED })]))[0]!;
    expect(c.mask?.paths).toContain("repeat_mode");
    expect(patchTask(c).repeatMode).toBe(RepeatMode.UNSPECIFIED);
  });

  it("PURGE of a list → CREATE with every client-settable list field", () => {
    const p = list("l2", {
      parentId: "l1",
      name: "Work",
      color: "#f00",
      emoji: "x",
      sortKey: "c",
      kind: ListKind.CUSTOM,
      createdAt: ts(1),
    });
    const inv = invertStep([mut(M1, Op.PURGE, "l2", { list: {} })], pre([], [p]));
    expect(inv).toHaveLength(1);
    const c = inv[0]!;
    expect(c).toMatchObject({ op: Op.CREATE, id: "l2", entity: EntityKind.LIST });
    expect(c.mask?.paths).toEqual([...LIST_CREATE_FIELDS]);
    for (const owned of LIST_OWNED) expect(c.mask?.paths).not.toContain(owned);
    expect(c.patch.case).toBe("list");
    const v = c.patch.value as List;
    expect(v).toMatchObject({
      id: "l2",
      parentId: "l1",
      name: "Work",
      color: "#f00",
      emoji: "x",
      sortKey: "c",
      kind: ListKind.CUSTOM,
      workspaceId: "",
    });
    expect(v.createdAt).toBeUndefined();
  });

  it("UPDATE [title] → UPDATE [title] with the old title", () => {
    const inv = invertStep(
      [mut(M1, Op.UPDATE, "t1", { task: { title: "New" }, paths: ["title"] })],
      pre([task("t1", { title: "Old", descriptionMd: "keep" })]),
    );
    expect(inv).toHaveLength(1);
    expect(inv[0]).toMatchObject({ op: Op.UPDATE, id: "t1", entity: EntityKind.TASK });
    expect(inv[0]!.mask?.paths).toEqual(["title"]);
    expect(patchTask(inv[0]!).title).toBe("Old");
    expect(patchTask(inv[0]!).id).toBe("t1");
  });

  it("UPDATE of a field the pre-image does not have → the inverse clears it", () => {
    const inv = invertStep(
      [mut(M1, Op.UPDATE, "t1", { task: { descriptionMd: "added" }, paths: ["description_md"] })],
      pre([task("t1")]),
    );
    expect(inv).toHaveLength(1);
    expect(inv[0]!.mask?.paths).toEqual(["description_md"]);
    expect(patchTask(inv[0]!).descriptionMd).toBe("");
  });

  it("DELETE (batch b) → RESTORE b", () => {
    const inv = invertStep([mut(M1, Op.DELETE, "t1", { trashBatchId: "b" })], pre([task("t1")]));
    expect(inv).toHaveLength(1);
    expect(inv[0]).toMatchObject({ op: Op.RESTORE, id: "t1", entity: EntityKind.TASK });
    expect(inv[0]!.trashBatchId).toBe("b");
  });

  it("RESTORE b of a task trashed in b → DELETE b", () => {
    const inv = invertStep(
      [mut(M1, Op.RESTORE, "t1", { trashBatchId: "b" })],
      pre([task("t1", { deletedAt: ts(1), trashBatchId: "b" })]),
    );
    expect(inv).toHaveLength(1);
    expect(inv[0]).toMatchObject({ op: Op.DELETE, id: "t1", entity: EntityKind.TASK });
    expect(inv[0]!.trashBatchId).toBe("b");
  });

  it("a RESTORE brings its batch back: a later UPDATE of another row of the batch is inverted, before the DELETE (ADR 0016)", () => {
    const M3 = "018f0000-0000-7000-8000-000000000003";
    const inv = invertStep(
      [
        mut(M1, Op.RESTORE, "root", { trashBatchId: "b" }),
        mut(M2, Op.UPDATE, "child", { task: { status: TaskStatus.BACKLOG }, paths: ["status"] }),
        // Another batch stays trashed: no inverse.
        mut(M3, Op.UPDATE, "other", { task: { status: TaskStatus.BACKLOG }, paths: ["status"] }),
      ],
      pre([
        task("root", { deletedAt: ts(1), trashBatchId: "b" }),
        task("child", { parentTaskId: "root", status: TaskStatus.TODO, deletedAt: ts(1), trashBatchId: "b" }),
        task("other", { status: TaskStatus.TODO, deletedAt: ts(1), trashBatchId: "x" }),
      ]),
    );
    expect(inv.map((m) => [m.op, m.id])).toEqual([
      [Op.UPDATE, "child"],
      [Op.DELETE, "root"],
    ]);
    expect(patchTask(inv[0]!).status).toBe(TaskStatus.TODO);
    // A RESTORE without a batch id brings no batch back.
    expect(
      invertStep(
        [mut(M1, Op.RESTORE, "root", { trashBatchId: "" }), mut(M2, Op.UPDATE, "child", { task: { title: "t" }, paths: ["title"] })],
        pre([task("root", { deletedAt: ts(1) }), task("child", { deletedAt: ts(1) })]),
      ).map((m) => m.op),
    ).toEqual([Op.DELETE]);
    // A RESTORE that has no inverse (another batch) restores nothing.
    expect(
      invertStep(
        [mut(M1, Op.RESTORE, "root", { trashBatchId: "x" }), mut(M2, Op.UPDATE, "child", { task: { title: "t" }, paths: ["title"] })],
        pre([task("root", { deletedAt: ts(1), trashBatchId: "b" }), task("child", { deletedAt: ts(1), trashBatchId: "x" })]),
      ),
    ).toEqual([]);
  });

  it("no inverse for a missing target", () => {
    expect(
      invertStep([mut(M1, Op.UPDATE, "nope", { task: { title: "x" }, paths: ["title"] })], pre()),
    ).toEqual([]);
    expect(invertStep([mut(M1, Op.DELETE, "nope", { trashBatchId: "b" })], pre())).toEqual([]);
    expect(invertStep([mut(M1, Op.PURGE, "nope")], pre())).toEqual([]);
    expect(invertStep([mut(M1, Op.RESTORE, "nope", { trashBatchId: "b" })], pre())).toEqual([]);
  });

  it("no inverse for UPDATE/DELETE of a trashed task or RESTORE of a live one", () => {
    const trashed = pre([task("t1", { deletedAt: ts(1), trashBatchId: "b" })]);
    const rename = mut(M1, Op.UPDATE, "t1", { task: { title: "x" }, paths: ["title"] });
    expect(invertStep([rename], trashed)).toEqual([]);
    expect(invertStep([mut(M1, Op.DELETE, "t1", { trashBatchId: "c" })], trashed)).toEqual([]);
    const restoreB = mut(M1, Op.RESTORE, "t1", { trashBatchId: "b" });
    expect(invertStep([restoreB], pre([task("t1")]))).toEqual([]);
    // Trashed in another batch.
    expect(invertStep([mut(M1, Op.RESTORE, "t1", { trashBatchId: "x" })], trashed)).toEqual([]);
  });

  it("two UPDATEs of one task → inverses in reverse order over the running overlay", () => {
    const inv = invertStep(
      [
        mut(M1, Op.UPDATE, "t1", { task: { title: "B" }, paths: ["title"] }),
        mut(M2, Op.UPDATE, "t1", { task: { title: "C" }, paths: ["title"] }),
      ],
      pre([task("t1", { title: "A" })]),
    );
    expect(inv.map((m) => patchTask(m).title)).toEqual(["B", "A"]);
  });

  it("CREATE then UPDATE in one step sees the created entity", () => {
    const inv = invertStep(
      [
        mut(M1, Op.CREATE, "t9", { task: { title: "first" }, paths: ["title"] }),
        mut(M2, Op.UPDATE, "t9", { task: { title: "second" }, paths: ["title"] }),
      ],
      pre(),
    );
    expect(inv.map((m) => m.op)).toEqual([Op.UPDATE, Op.PURGE]);
    expect(patchTask(inv[0]!).title).toBe("first");
  });

  it("an UPDATE after a DELETE of the same task in one step has no inverse", () => {
    const inv = invertStep(
      [
        mut(M1, Op.DELETE, "t1", { trashBatchId: "b" }),
        mut(M2, Op.UPDATE, "t1", { task: { title: "x" }, paths: ["title"] }),
      ],
      pre([task("t1")]),
    );
    expect(inv.map((m) => m.op)).toEqual([Op.RESTORE]);
  });

  it("tasks and lists with the same id do not share an overlay entry", () => {
    const inv = invertStep(
      [mut(M1, Op.UPDATE, "x", { list: { name: "N" }, paths: ["name"] })],
      pre([task("x")], [list("x", { name: "Old" })]),
    );
    expect(inv).toHaveLength(1);
    expect(inv[0]!.entity).toBe(EntityKind.LIST);
    expect((inv[0]!.patch.value as List).name).toBe("Old");
  });
});

describe("invertStep: tags and links (M2c, ADR 0007)", () => {
  const patchTag = (m: Mutation) => {
    expect(m.patch.case).toBe("tag");
    return m.patch.value as Tag;
  };

  it("link PURGE → CREATE with task_id and tag_id only (R3)", () => {
    const p = taskTag("t1", "g1", { createdAt: ts(1), updatedAt: ts(2) });
    const inv = invertStep([mut(M1, Op.PURGE, p.id, { entity: EntityKind.TASK_TAG })], pre([], [], [], [p]));
    expect(inv).toHaveLength(1);
    const c = inv[0]!;
    expect(c).toMatchObject({ op: Op.CREATE, id: "t1:g1", entity: EntityKind.TASK_TAG, clientMutId: "" });
    expect(c.mask?.paths).toEqual(["task_id", "tag_id"]);
    expect(c.patch.case).toBe("taskTag");
    const v = c.patch.value as TaskTag;
    expect(v).toMatchObject({ id: "t1:g1", taskId: "t1", tagId: "g1", workspaceId: "" });
    expect(v.createdAt).toBeUndefined();
    expect(v.updatedAt).toBeUndefined();
  });

  it("link CREATE → PURGE of the link (R3)", () => {
    const inv = invertStep(
      [mut(M1, Op.CREATE, "t1:g1", { taskTag: { taskId: "t1", tagId: "g1" }, paths: ["task_id", "tag_id"] })],
      pre(),
    );
    expect(inv).toHaveLength(1);
    expect(inv[0]).toMatchObject({ op: Op.PURGE, id: "t1:g1", entity: EntityKind.TASK_TAG });
    expect(inv[0]!.patch.case).toBeUndefined();
  });

  it("no inverse for a CREATE of a link the pre-image already has (idempotent create, ADR 0007)", () => {
    const link = { taskId: "t1", tagId: "g1" };
    const create = mut(M1, Op.CREATE, "t1:g1", { taskTag: link, paths: ["task_id", "tag_id"] });
    expect(invertStep([create], pre([], [], [], [taskTag("t1", "g1")]))).toEqual([]);
  });

  it("no inverse for an UPDATE, DELETE or RESTORE of a link (the server rejects them: INVALID)", () => {
    const links = pre([], [], [], [taskTag("t1", "g1")]);
    const id = "t1:g1";
    const entity = EntityKind.TASK_TAG;
    const update = mut(M1, Op.UPDATE, id, { taskTag: { tagId: "g2" }, paths: ["tag_id"] });
    expect(invertStep([update], links)).toEqual([]);
    expect(invertStep([mut(M1, Op.DELETE, id, { entity, trashBatchId: "b" })], links)).toEqual([]);
    expect(invertStep([mut(M1, Op.RESTORE, id, { entity, trashBatchId: "b" })], links)).toEqual([]);
  });

  it("tag UPDATE [name] → UPDATE [name] with the old name", () => {
    const inv = invertStep(
      [mut(M1, Op.UPDATE, "g1", { tag: { name: "home" }, paths: ["name"] })],
      pre([], [], [tag("g1", { name: "work", color: "blue" })]),
    );
    expect(inv).toHaveLength(1);
    expect(inv[0]).toMatchObject({ op: Op.UPDATE, id: "g1", entity: EntityKind.TAG });
    expect(inv[0]!.mask?.paths).toEqual(["name"]);
    expect(patchTag(inv[0]!)).toMatchObject({ id: "g1", name: "work", color: "" });
  });

  it("tag DELETE (batch b) → RESTORE b; RESTORE b of a tag trashed in b → DELETE b", () => {
    const del = invertStep(
      [mut(M1, Op.DELETE, "g1", { entity: EntityKind.TAG, trashBatchId: "b" })],
      pre([], [], [tag("g1")]),
    );
    expect(del).toHaveLength(1);
    expect(del[0]).toMatchObject({ op: Op.RESTORE, id: "g1", entity: EntityKind.TAG, trashBatchId: "b" });
    const res = invertStep(
      [mut(M1, Op.RESTORE, "g1", { entity: EntityKind.TAG, trashBatchId: "b" })],
      pre([], [], [tag("g1", { deletedAt: ts(1), trashBatchId: "b" })]),
    );
    expect(res).toHaveLength(1);
    expect(res[0]).toMatchObject({ op: Op.DELETE, id: "g1", entity: EntityKind.TAG, trashBatchId: "b" });
  });

  it("no inverse for UPDATE/DELETE of a trashed tag", () => {
    const trashed = pre([], [], [tag("g1", { deletedAt: ts(1), trashBatchId: "b" })]);
    expect(invertStep([mut(M1, Op.UPDATE, "g1", { tag: { name: "x" }, paths: ["name"] })], trashed)).toEqual([]);
    const del = mut(M1, Op.DELETE, "g1", { entity: EntityKind.TAG, trashBatchId: "c" });
    expect(invertStep([del], trashed)).toEqual([]);
  });

  it("tag PURGE → CREATE of name, color and sort_key", () => {
    const p = tag("g1", { name: "work", color: "green", sortKey: "c", createdAt: ts(1) });
    const inv = invertStep([mut(M1, Op.PURGE, "g1", { entity: EntityKind.TAG })], pre([], [], [p]));
    expect(inv).toHaveLength(1);
    expect(inv[0]).toMatchObject({ op: Op.CREATE, id: "g1", entity: EntityKind.TAG });
    expect(inv[0]!.mask?.paths).toEqual(["name", "color", "sort_key"]);
    const v = patchTag(inv[0]!);
    expect(v).toMatchObject({ id: "g1", name: "work", color: "green", sortKey: "c", workspaceId: "" });
    expect(v.createdAt).toBeUndefined();
  });

  it("a tag CREATE and its link CREATE in one step → link PURGE, then tag PURGE", () => {
    const inv = invertStep(
      [
        mut(M1, Op.CREATE, "g9", { tag: { name: "new" }, paths: ["name", "color", "sort_key"] }),
        mut(M2, Op.CREATE, "t1:g9", { taskTag: { taskId: "t1", tagId: "g9" }, paths: ["task_id", "tag_id"] }),
      ],
      pre([task("t1")]),
    );
    expect(inv.map((m) => [m.op, m.entity, m.id])).toEqual([
      [Op.PURGE, EntityKind.TASK_TAG, "t1:g9"],
      [Op.PURGE, EntityKind.TAG, "g9"],
    ]);
  });

  it("a tag and a task with the same id do not share an overlay entry", () => {
    const inv = invertStep(
      [mut(M1, Op.UPDATE, "x", { tag: { name: "N" }, paths: ["name"] })],
      pre([task("x", { title: "task" })], [], [tag("x", { name: "Old" })]),
    );
    expect(inv).toHaveLength(1);
    expect(inv[0]!.entity).toBe(EntityKind.TAG);
    expect(patchTag(inv[0]!).name).toBe("Old");
  });
});

describe("invertStep: user settings (ADR 0011)", () => {
  it("UPDATE → UPDATE of the old masked value", () => {
    const row = settings("s1", "u1", { weekStart: 1, defaultDurationMin: 30 });
    const inv = invertStep(
      [mut(M1, Op.UPDATE, "s1", { settings: { weekStart: 7 }, paths: ["week_start"] })],
      pre([], [], [], [], [row]),
    );
    expect(inv).toHaveLength(1);
    expect(inv[0]!.op).toBe(Op.UPDATE);
    expect(inv[0]!.mask?.paths).toEqual(["week_start"]);
    expect(inv[0]!.patch.case === "userSettings" && inv[0]!.patch.value.weekStart).toBe(1);
  });

  it("an UPDATE of M5c's fields restores the old zone and default reminders", () => {
    const row = settings("s1", "u1", { timezone: "Europe/Berlin", defaultRemindersTimed: reminders("b15"), defaultRemindersAllDay: [] });
    const inv = invertStep(
      [
        mut(M1, Op.UPDATE, "s1", { settings: { timezone: "Asia/Tokyo" }, paths: ["timezone"] }),
        mut(M2, Op.UPDATE, "s1", { settings: { defaultRemindersTimed: [], defaultRemindersAllDay: reminders("d0m540") }, paths: ["default_reminders_timed", "default_reminders_all_day"] }),
      ],
      pre([], [], [], [], [row]),
    );
    expect(inv.map((m) => m.mask?.paths)).toEqual([["default_reminders_timed", "default_reminders_all_day"], ["timezone"]]);
    const v = (m: Mutation) => (m.patch.case === "userSettings" ? m.patch.value : undefined);
    expect(v(inv[0]!)).toMatchObject({ defaultRemindersTimed: reminders("b15"), defaultRemindersAllDay: [] });
    expect(v(inv[1]!)?.timezone).toBe("Europe/Berlin");
  });

  it("a missing row has no inverse", () => {
    const m = mut(M1, Op.UPDATE, "s1", { settings: { weekStart: 7 }, paths: ["week_start"] });
    expect(invertStep([m], pre())).toEqual([]);
  });
});

describe("invertStep: attachments (M5d A22)", () => {
  it("a CREATE has no inverse: attachment.create is no undo step, and a step holding one inverts only the rest", () => {
    const create = mut(M1, Op.CREATE, "a1", { attachment: { taskId: "t1", name: "a.pdf" }, paths: ["task_id", "name"] });
    expect(invertStep([create], pre([task("t1")]))).toEqual([]);
    const rename = mut(M2, Op.UPDATE, "t1", { task: { title: "new" }, paths: ["title"] });
    const inv = invertStep([create, rename], pre([task("t1", { title: "old" })]));
    expect(inv).toHaveLength(1);
    expect(inv[0]!.entity).toBe(EntityKind.TASK);
  });
});
