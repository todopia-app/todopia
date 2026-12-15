import { describe, expect, it } from "vitest";
import { EntityKind, Op, TaskStatus, type Attachment, type Goal, type GoalCheckin, type Tag, type Task, type TaskTag, type UserSettings } from "../core/pb/todopia/sync/v1/entities_pb";
import { uuidv7 } from "../core/id";
import { KINDS, kindOf, rebase } from "./rebase";
import { attachment, goal, goalCheckin, list, mut, settings, tag, task, taskTag, ts } from "../../../test/sync-fixtures";

const V7 = uuidv7(1_700_000_000_000);

describe("rebase", () => {
  it("returns a copy of confirmed when nothing is pending", () => {
    const c = task("t1");
    const out = rebase(c, []) as Task;
    expect(out).toEqual(c);
    expect(out).not.toBe(c);
  });

  it("returns undefined for nothing confirmed and nothing pending", () => {
    expect(rebase(undefined, [])).toBeUndefined();
  });

  it("CREATE uses the patch as the base", () => {
    const m = mut("m1", Op.CREATE, "t1", { task: { title: "new", priority: 2 } });
    const out = rebase(undefined, [m]) as Task;
    expect(out.title).toBe("new");
    expect(out.priority).toBe(2);
    expect(out).not.toBe(m.patch.value);
  });

  it("UPDATE copies only the masked paths (snake_case path to camelCase field)", () => {
    const c = task("t1", { title: "old", descriptionMd: "keep", priority: 1 });
    const m = mut("m1", Op.UPDATE, "t1", {
      task: { title: "new", descriptionMd: "ignored", priority: 9 },
      paths: ["title", "priority"],
    });
    const out = rebase(c, [m]) as Task;
    expect(out.title).toBe("new");
    expect(out.priority).toBe(9);
    expect(out.descriptionMd).toBe("keep");
    expect(c.title).toBe("old"); // input untouched
  });

  it("UPDATE maps multi-word snake_case paths generically", () => {
    const c = task("t1", { listId: "l1", sortKey: "a" });
    const m = mut("m1", Op.UPDATE, "t1", {
      task: { listId: "l2", sortKey: "b", parentTaskId: "p" },
      paths: ["list_id", "sort_key", "parent_task_id"],
    });
    const out = rebase(c, [m]) as Task;
    expect([out.listId, out.sortKey, out.parentTaskId]).toEqual(["l2", "b", "p"]);
  });

  it("UPDATE with an unset value in the mask clears a message field", () => {
    const c = task("t1", { startAt: ts(1000), status: TaskStatus.TODO });
    const m = mut("m1", Op.UPDATE, "t1", { task: {}, paths: ["start_at", "status"] });
    const out = rebase(c, [m]) as Task;
    expect(out.startAt).toBeUndefined();
    expect(out.status).toBe(TaskStatus.UNSPECIFIED);
  });

  it("UPDATE copies a Timestamp", () => {
    const m = mut("m1", Op.UPDATE, "t1", { task: { startAt: ts(5000) }, paths: ["start_at"] });
    const out = rebase(task("t1"), [m]) as Task;
    expect(out.startAt?.seconds).toBe(5n);
  });

  it("UPDATE ignores unknown paths and nested paths", () => {
    const c = task("t1", { title: "old" });
    const m = mut("m1", Op.UPDATE, "t1", {
      task: { title: "new" },
      paths: ["nope", "start_at.seconds"],
    });
    expect(rebase(c, [m])).toEqual(c);
  });

  it("UPDATE on a missing entity is a no-op", () => {
    const m = mut("m1", Op.UPDATE, "t1", { task: { title: "x" }, paths: ["title"] });
    expect(rebase(undefined, [m])).toBeUndefined();
  });

  it("UPDATE applies to lists too", () => {
    const m = mut("m1", Op.UPDATE, "l1", { list: { name: "renamed", color: "red" }, paths: ["name"] });
    const out = rebase(list("l1", { color: "blue" }), [m]);
    expect(out && "name" in out && out.name).toBe("renamed");
    expect(out && "color" in out && out.color).toBe("blue");
  });

  it("DELETE sets deletedAt and trashBatchId", () => {
    const m = mut(V7, Op.DELETE, "t1", { trashBatchId: "b1" });
    const out = rebase(task("t1"), [m]) as Task;
    expect(out.trashBatchId).toBe("b1");
    expect(out.deletedAt?.seconds).toBe(1_700_000_000n);
  });

  it("DELETE time is deterministic across recomputes (taken from the mutation id)", () => {
    const m = mut(V7, Op.DELETE, "t1", { trashBatchId: "b1" });
    const a = rebase(task("t1"), [m]) as Task;
    const b = rebase(task("t1"), [m]) as Task;
    expect(a.deletedAt).toEqual(b.deletedAt);
  });

  it("UPDATE on a trashed entity is skipped", () => {
    const c = task("t1", { title: "old", deletedAt: ts(1), trashBatchId: "b" });
    const m = mut("m1", Op.UPDATE, "t1", { task: { title: "new" }, paths: ["title"] });
    expect((rebase(c, [m]) as Task).title).toBe("old");
  });

  it("DELETE of an already trashed entity keeps its original batch", () => {
    const c = task("t1", { deletedAt: ts(1), trashBatchId: "old" });
    const out = rebase(c, [mut("m1", Op.DELETE, "t1", { trashBatchId: "b2" })]) as Task;
    expect(out.trashBatchId).toBe("old");
  });

  it("RESTORE with a matching batch clears deletedAt and trashBatchId", () => {
    const c = task("t1", { deletedAt: ts(1), trashBatchId: "b1" });
    const out = rebase(c, [mut("m1", Op.RESTORE, "t1", { trashBatchId: "b1" })]) as Task;
    expect(out.deletedAt).toBeUndefined();
    expect(out.trashBatchId).toBe("");
  });

  it("RESTORE with a different batch leaves the entity trashed", () => {
    const c = task("t1", { deletedAt: ts(1), trashBatchId: "b1" });
    const out = rebase(c, [mut("m1", Op.RESTORE, "t1", { trashBatchId: "other" })]) as Task;
    expect(out.trashBatchId).toBe("b1");
    expect(out.deletedAt).toBeDefined();
  });

  it("PURGE yields undefined", () => {
    expect(rebase(task("t1"), [mut("m1", Op.PURGE, "t1")])).toBeUndefined();
  });

  it("applies mutations in order", () => {
    const ms = [
      mut("m1", Op.CREATE, "t1", { task: { title: "a" } }),
      mut("m2", Op.UPDATE, "t1", { task: { title: "b" }, paths: ["title"] }),
      mut("m3", Op.DELETE, "t1", { trashBatchId: "b" }),
      mut("m4", Op.RESTORE, "t1", { trashBatchId: "b" }),
      mut("m5", Op.UPDATE, "t1", { task: { title: "c" }, paths: ["title"] }),
    ];
    const out = rebase(undefined, ms) as Task;
    expect(out.title).toBe("c");
    expect(out.deletedAt).toBeUndefined();
  });

  it("a PURGE ends the history: nothing before it shows, an UPDATE after it applies to nothing", () => {
    const ms = [
      mut("m1", Op.UPDATE, "t1", { task: { title: "b" }, paths: ["title"] }),
      mut("m2", Op.PURGE, "t1"),
      mut("m3", Op.UPDATE, "t1", { task: { title: "c" }, paths: ["title"] }),
    ];
    expect(rebase(task("t1", { title: "a" }), ms)).toBeUndefined();
  });

  it("a CREATE after a PURGE (an undone delete forever) is the base, whatever came before", () => {
    const ms = [
      mut("m1", Op.DELETE, "t1", { trashBatchId: "b" }),
      mut("m2", Op.PURGE, "t1", { trashBatchId: "b" }),
      mut("m3", Op.CREATE, "t1", { task: { title: "again" } }),
      mut("m4", Op.UPDATE, "t1", { task: { title: "edited" }, paths: ["title"] }),
    ];
    const out = rebase(task("t1", { title: "a" }), ms) as Task;
    expect(out.title).toBe("edited");
    expect(out.deletedAt).toBeUndefined();
  });

  it("never mutates the confirmed row or a patch, on any path", () => {
    const c = task("t1", { title: "a", deletedAt: undefined });
    const create = mut("m1", Op.CREATE, "t1", { task: { title: "p" } });
    const update = mut("m2", Op.UPDATE, "t1", { task: { title: "q" }, paths: ["title"] });
    const del = mut("m3", Op.DELETE, "t1", { trashBatchId: "b" });
    const before = JSON.stringify([c, create, update, del], (_, v) => (typeof v === "bigint" ? v.toString() : v));
    rebase(c, [update, del]);
    rebase(c, [create, update, del]);
    rebase(c, [mut("m0", Op.PURGE, "t1"), create, update]);
    expect(JSON.stringify([c, create, update, del], (_, v) => (typeof v === "bigint" ? v.toString() : v))).toBe(before);
  });

  describe("tag and task_tag", () => {
    it("a tag is rebased like the other kinds: create, masked update, trash, restore", () => {
      const created = rebase(undefined, [mut("m1", Op.CREATE, "g1", { tag: { name: "work", color: "red" } })]) as Tag;
      expect(created).toMatchObject({ name: "work", color: "red" });
      const renamed = rebase(created, [
        mut("m2", Op.UPDATE, "g1", { tag: { name: "home", color: "blue" }, paths: ["name"] }),
      ]) as Tag;
      expect(renamed).toMatchObject({ name: "home", color: "red" });
      const trashed = rebase(renamed, [mut(V7, Op.DELETE, "g1", { tag: {}, trashBatchId: "b1" })]) as Tag;
      expect(trashed.deletedAt).toEqual(ts(1_700_000_000_000));
      expect(trashed.trashBatchId).toBe("b1");
      const restored = rebase(trashed, [mut("m4", Op.RESTORE, "g1", { tag: {}, trashBatchId: "b1" })]) as Tag;
      expect(restored.deletedAt).toBeUndefined();
    });

    it("a link CREATE uses the patch as the base and PURGE removes it", () => {
      const m = mut("m1", Op.CREATE, "t1:g1", { taskTag: { taskId: "t1", tagId: "g1" } });
      const out = rebase(undefined, [m]) as TaskTag;
      expect(out).toMatchObject({ id: "t1:g1", taskId: "t1", tagId: "g1" });
      expect(rebase(out, [mut("m2", Op.PURGE, "t1:g1", { entity: EntityKind.TASK_TAG })])).toBeUndefined();
    });

    it("DELETE and RESTORE of a link are no-ops (a link has no trash fields; the server rejects them)", () => {
      const c = taskTag("t1", "g1");
      const out = rebase(c, [
        mut(V7, Op.DELETE, c.id, { entity: EntityKind.TASK_TAG, trashBatchId: "b1" }),
        mut("m2", Op.RESTORE, c.id, { entity: EntityKind.TASK_TAG, trashBatchId: "b1" }),
      ]);
      expect(out).toEqual(c);
      expect(out).not.toHaveProperty("deletedAt");
      expect(out).not.toHaveProperty("trashBatchId");
    });

    it("a masked UPDATE of a link is a no-op (links are immutable; the server rejects it)", () => {
      const c = taskTag("t1", "g1");
      const out = rebase(c, [
        mut("m1", Op.UPDATE, c.id, { taskTag: { taskId: "t2", tagId: "g2" }, paths: ["task_id", "tag_id"] }),
      ]);
      expect(out).toEqual(c);
    });

    it("an UPDATE of a tag with a task patch is ignored (kinds never mix)", () => {
      const c = tag("g1", { name: "work" });
      const out = rebase(c, [mut("m1", Op.UPDATE, "g1", { task: { title: "x" }, paths: ["name", "title"] })]) as Tag;
      expect(out.name).toBe("work");
    });
  });

  describe("goal and goal_checkin (goals spec §4)", () => {
    it("the kinds of a goal and a check-in", () => {
      expect(kindOf(goal("g1"))).toBe("goal");
      expect(kindOf(goalCheckin("c1", "g1"))).toBe("goal_checkin");
    });

    it("a goal is rebased like a tag: create, masked update, trash, restore", () => {
      const created = rebase(undefined, [mut("m1", Op.CREATE, "g1", { goal: { title: "Run", milestones: [25, 50] } })]) as Goal;
      expect(created).toMatchObject({ title: "Run", milestones: [25, 50] });
      const edited = rebase(created, [mut("m2", Op.UPDATE, "g1", { goal: { title: "x", milestones: [40] }, paths: ["milestones"] })]) as Goal;
      expect(edited).toMatchObject({ title: "Run", milestones: [40] });
      const trashed = rebase(edited, [mut(V7, Op.DELETE, "g1", { entity: EntityKind.GOAL, trashBatchId: "b1" })]) as Goal;
      expect(trashed).toMatchObject({ deletedAt: ts(1_700_000_000_000), trashBatchId: "b1" });
      const restored = rebase(trashed, [mut("m4", Op.RESTORE, "g1", { entity: EntityKind.GOAL, trashBatchId: "b1" })]) as Goal;
      expect(restored.deletedAt).toBeUndefined();
    });

    it("a check-in: CREATE, a value UPDATE and PURGE apply", () => {
      const created = rebase(undefined, [mut("m1", Op.CREATE, "c1", { goalCheckin: { goalId: "g1", date: "2026-12-10", value: 5 } })]) as GoalCheckin;
      expect(created).toMatchObject({ goalId: "g1", date: "2026-12-10", value: 5 });
      const edited = rebase(created, [mut("m2", Op.UPDATE, "c1", { goalCheckin: { value: 7 }, paths: ["value"] })]) as GoalCheckin;
      expect(edited.value).toBe(7);
      expect(rebase(edited, [mut("m3", Op.PURGE, "c1", { entity: EntityKind.GOAL_CHECKIN })])).toBeUndefined();
    });

    it("a DELETE or RESTORE of a check-in itself is a no-op (the server refuses it: it is trashed only with its goal)", () => {
      const live = goalCheckin("c1", "g1");
      expect(rebase(live, [mut(V7, Op.DELETE, "c1", { entity: EntityKind.GOAL_CHECKIN, trashBatchId: "b1" })])).toEqual(live);
      const trashed = goalCheckin("c2", "g1", { deletedAt: ts(5), trashBatchId: "b1" });
      expect(rebase(trashed, [mut("m2", Op.RESTORE, "c2", { entity: EntityKind.GOAL_CHECKIN, trashBatchId: "b1" })])).toEqual(trashed);
    });

    it("a check-in trashed with its goal comes back with the goal's batch RESTORE; refuses an UPDATE while trashed", () => {
      const trashed = goalCheckin("c1", "g1", { deletedAt: ts(5), trashBatchId: "b1" });
      expect(rebase(trashed, [mut("m1", Op.UPDATE, "c1", { goalCheckin: { value: 7 }, paths: ["value"] })])).toEqual(trashed);
      const back = rebase(trashed, [mut("m2", Op.RESTORE, "g1", { entity: EntityKind.GOAL, trashBatchId: "b1" })]) as GoalCheckin;
      expect(back).toMatchObject({ deletedAt: undefined, trashBatchId: "" });
    });
  });

  describe("user_settings", () => {
    const c = settings("s1", "u1", { weekStart: 0, defaultDurationMin: 60 });

    it("UPDATE copies only the masked paths", () => {
      const m = mut("m1", Op.UPDATE, "s1", {
        settings: { weekStart: 1, defaultDurationMin: 90 },
        paths: ["week_start"],
      });
      const out = rebase(c, [m]) as UserSettings;
      expect(out.weekStart).toBe(1);
      expect(out.defaultDurationMin).toBe(60);
      expect(c.weekStart).toBe(0);
    });

    it("DELETE and RESTORE are no-ops (the row has no trash fields)", () => {
      const del = mut("m1", Op.DELETE, "s1", { entity: EntityKind.USER_SETTINGS, trashBatchId: "b" });
      const res = mut("m2", Op.RESTORE, "s1", { entity: EntityKind.USER_SETTINGS, trashBatchId: "b" });
      expect(rebase(c, [del, res])).toEqual(c);
    });
  });

  describe("attachment", () => {
    const c = attachment("a1", { taskId: "t1", name: "a.pdf", sizeBytes: 5n, referenced: true });

    it("CREATE uses the patch as the base (bigint and bytes survive the clone)", () => {
      const m = mut("m1", Op.CREATE, "a1", { attachment: { taskId: "t1", sizeBytes: 5n, waveform: new Uint8Array([1, 2]) } });
      const out = rebase(undefined, [m]) as Attachment;
      expect(out).toMatchObject({ id: "a1", taskId: "t1", sizeBytes: 5n });
      expect([...out.waveform]).toEqual([1, 2]);
      expect(out).not.toBe(m.patch.value);
    });

    it("a client UPDATE, DELETE and RESTORE change nothing (the server rejects them; only it writes the row)", () => {
      const out = rebase(c, [
        mut("m1", Op.UPDATE, "a1", { attachment: { name: "x", referenced: false }, paths: ["name", "referenced"] }),
        mut(V7, Op.DELETE, "a1", { entity: EntityKind.ATTACHMENT, trashBatchId: "b" }),
        mut("m3", Op.RESTORE, "a1", { entity: EntityKind.ATTACHMENT, trashBatchId: "b" }),
      ]);
      expect(out).toEqual(c);
      expect(out).not.toHaveProperty("deletedAt");
    });

    it("PURGE yields undefined", () => {
      expect(rebase(c, [mut("m1", Op.PURGE, "a1", { entity: EntityKind.ATTACHMENT })])).toBeUndefined();
    });
  });

  it("the link, the attachment, the calendar account, the external event and the entitlement are flagged immutable, no other", () => {
    expect(Object.entries(KINDS).filter(([, k]) => k.immutable).map(([name]) => name)).toEqual([
      "task_tag",
      "attachment",
      "calendar_account",
      "external_event",
      "entitlement",
    ]);
  });
});
