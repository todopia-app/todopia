import { describe, expect, it, vi } from "vitest";
import { EntityKind, Op } from "../core/pb/todopia/sync/v1/entities_pb";
import { addTag, linkId, removeTag, TASK_TAG_NAMESPACE } from "./task-tag";
import { taskTag } from "../../../test/sync-fixtures";

// Shared with server/internal/planner/tasktag (TestLinkIDVector): both sides must agree.
const TASK = "01900000-0000-7000-8000-000000000001";
const TAG = "01900000-0000-7000-8000-000000000002";

describe("linkId", () => {
  it("matches the Go vector", () => {
    expect(TASK_TAG_NAMESPACE).toBe("b22bf3e1-46d9-4d64-85c8-2ba2376bf4b2");
    expect(linkId(TASK, TAG)).toBe("de2cde0f-1a39-55a1-bcaa-43c445f1f470");
  });

  it("depends on the order of the pair", () => {
    expect(linkId(TAG, TASK)).not.toBe(linkId(TASK, TAG));
  });
});

describe("before the UUIDv5 chunk has landed (shell budget)", () => {
  it("linkId and addTag throw UuidNotLoaded; removeTag needs no id", async () => {
    vi.resetModules();
    const m = await import("./task-tag");
    expect(() => m.linkId(TASK, TAG)).toThrow(m.UuidNotLoaded);
    expect(() => m.addTag(TASK, TAG)).toThrow(m.UuidNotLoaded);
    expect(m.removeTag(taskTag(TASK, TAG, { id: "x" })).op).toBe(Op.PURGE);
    await (await import("../core/uuid5-chunk")).loadUuid5();
    expect(m.linkId(TASK, TAG)).toBe("de2cde0f-1a39-55a1-bcaa-43c445f1f470");
  });
});

describe("link builders", () => {
  it("addTag is a CREATE whose id is the link id", () => {
    const m = addTag(TASK, TAG);
    expect(m.op).toBe(Op.CREATE);
    expect(m.entity).toBe(EntityKind.TASK_TAG);
    expect(m.id).toBe("de2cde0f-1a39-55a1-bcaa-43c445f1f470");
    expect(m.clientMutId).toBe("");
    expect(m.patch.case).toBe("taskTag");
    expect(m.patch.value).toMatchObject({ id: m.id, taskId: TASK, tagId: TAG });
    expect([...(m.mask?.paths ?? [])].sort()).toEqual(["tag_id", "task_id"]);
  });

  it("removeTag is a PURGE of the link, without a patch", () => {
    const l = taskTag(TASK, TAG, { id: linkId(TASK, TAG) });
    const m = removeTag(l);
    expect(m.op).toBe(Op.PURGE);
    expect(m.entity).toBe(EntityKind.TASK_TAG);
    expect(m.id).toBe(l.id);
    expect(m.clientMutId).toBe("");
    expect(m.patch.case).toBeUndefined();
  });
});
