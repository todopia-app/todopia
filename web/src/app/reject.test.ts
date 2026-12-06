import { beforeEach, describe, expect, it, vi } from "vitest";
import { EntityKind, Op, RejectCode } from "../lib/core/pb/todopia/sync/v1/entities_pb";
import { rejectMessage } from "../lib/commands/messages";
import { mut } from "../../test/sync-fixtures";

// The app's reject handler (spec M2c §6.1): a reject is an error notice, except where the wanted
// state holds anyway. The texts are the lazy `messages` chunk's: a fresh module per test, so each starts unloaded.

let rejectNotice: typeof import("./reject").rejectNotice;
let loadMessages: typeof import("./reject").loadMessages;
beforeEach(async () => {
  vi.resetModules();
  ({ rejectNotice, loadMessages } = await import("./reject"));
});

const info = (m: ReturnType<typeof mut>, code: RejectCode) => ({ mutation: m, code, message: "" });

describe("rejectNotice", () => {
  it("skips a task_tag PURGE rejected NOT_FOUND (another device removed the tag first)", () => {
    const purge = mut("m1", Op.PURGE, "link", { entity: EntityKind.TASK_TAG });
    expect(rejectNotice(info(purge, RejectCode.NOT_FOUND))).toBeUndefined();
  });

  it("says the generic sentence until the messages chunk has loaded, then the code's own", async () => {
    const forbidden = mut("m1", Op.PURGE, "link", { entity: EntityKind.TASK_TAG });
    expect(rejectNotice(info(forbidden, RejectCode.FORBIDDEN))).toBe("The server rejected a change.");
    await loadMessages();
    expect(rejectNotice(info(forbidden, RejectCode.FORBIDDEN))).toBe("You are not allowed to change that item.");
  });

  it("notifies every other reject with its message", async () => {
    await loadMessages();
    const purge = mut("m1", Op.PURGE, "link", { entity: EntityKind.TASK_TAG });
    expect(rejectNotice(info(purge, RejectCode.FORBIDDEN))).toBe(rejectMessage(RejectCode.FORBIDDEN));
    const create = mut("m2", Op.CREATE, "link", { taskTag: { taskId: "t", tagId: "g" } });
    expect(rejectNotice(info(create, RejectCode.NOT_FOUND))).toBe(rejectMessage(RejectCode.NOT_FOUND));
    const purgeTask = mut("m3", Op.PURGE, "t1", { entity: EntityKind.TASK });
    expect(rejectNotice(info(purgeTask, RejectCode.NOT_FOUND))).toBe(rejectMessage(RejectCode.NOT_FOUND));
  });
});
