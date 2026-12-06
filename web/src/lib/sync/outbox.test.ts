import { describe, expect, it } from "vitest";
import { Op } from "../core/pb/todopia/sync/v1/entities_pb";
import { Outbox } from "./outbox";
import { mut } from "../../../test/sync-fixtures";

describe("Outbox", () => {
  it("enqueue returns increasing seq and keeps order", () => {
    const o = new Outbox();
    const s1 = o.enqueue(mut("a", Op.CREATE, "t1"));
    const s2 = o.enqueue(mut("b", Op.UPDATE, "t1"));
    expect(s2).toBeGreaterThan(s1);
    expect(o.all().map((m) => m.clientMutId)).toEqual(["a", "b"]);
  });

  it("pendingFor filters by entity id in order", () => {
    const o = new Outbox();
    o.enqueue(mut("a", Op.CREATE, "t1"));
    o.enqueue(mut("b", Op.CREATE, "t2"));
    o.enqueue(mut("c", Op.UPDATE, "t1"));
    expect(o.pendingFor("t1").map((m) => m.clientMutId)).toEqual(["a", "c"]);
    expect(o.pendingFor("zz")).toEqual([]);
  });

  it("ack removes; reject removes and returns the mutation", () => {
    const o = new Outbox();
    o.enqueue(mut("a", Op.CREATE, "t1"));
    o.enqueue(mut("b", Op.UPDATE, "t1"));
    expect(o.ack("a")).toBe(true);
    expect(o.all().map((m) => m.clientMutId)).toEqual(["b"]);
    expect(o.reject("b")?.clientMutId).toBe("b");
    expect(o.all()).toEqual([]);
    expect(o.reject("b")).toBeUndefined();
    expect(o.ack("nope")).toBe(false);
  });

  it("restore orders by clientMutId and keeps enqueueing after it", () => {
    const o = new Outbox();
    o.restore([mut("c", Op.UPDATE, "t1"), mut("a", Op.CREATE, "t1"), mut("B", Op.UPDATE, "t1")]);
    expect(o.all().map((m) => m.clientMutId)).toEqual(["B", "a", "c"]); // code units: B < a
    o.enqueue(mut("d", Op.UPDATE, "t1"));
    expect(o.all().map((m) => m.clientMutId)).toEqual(["B", "a", "c", "d"]);
  });

  it("has() follows enqueue, reject and restore", () => {
    const o = new Outbox();
    o.enqueue(mut("a", Op.CREATE, "t1"));
    expect(o.has("a")).toBe(true);
    o.reject("a");
    expect(o.has("a")).toBe(false);
    o.restore([mut("b", Op.CREATE, "t1")]);
    expect([o.has("a"), o.has("b")]).toEqual([false, true]);
  });

  it("pendingForWithBatch: the entity's own mutations and its batch's RESTORE / PURGE, in send order, each once", () => {
    const o = new Outbox();
    o.enqueue(mut("a", Op.DELETE, "t1", { trashBatchId: "b1" }));
    o.enqueue(mut("b", Op.RESTORE, "l1", { trashBatchId: "b1" })); // the batch's root: a batch op for t1
    o.enqueue(mut("c", Op.UPDATE, "t2"));
    o.enqueue(mut("d", Op.PURGE, "t1", { trashBatchId: "b1" })); // its own and a batch op: once
    o.enqueue(mut("e", Op.PURGE, "l2", { trashBatchId: "b2" })); // another batch
    o.enqueue(mut("f", Op.PURGE, "x", { trashBatchId: "" })); // a per-row purge is no batch op
    expect(o.pendingForWithBatch("t1", "b1").map((m) => m.clientMutId)).toEqual(["a", "b", "d"]);
    expect(o.pendingForWithBatch("t1", "").map((m) => m.clientMutId)).toEqual(["a", "d"]);
    expect(o.pendingForWithBatch("t9", "b1").map((m) => m.clientMutId)).toEqual(["b", "d"]);
    expect(o.pendingForWithBatch("t9", "")).toEqual([]);
  });

  it("ack, reject and restore keep the entity and batch indexes in step", () => {
    const o = new Outbox();
    o.enqueue(mut("a", Op.UPDATE, "t1"));
    o.enqueue(mut("b", Op.RESTORE, "l1", { trashBatchId: "b1" }));
    expect(o.ack("b")).toBe(true);
    expect(o.pendingForWithBatch("t1", "b1").map((m) => m.clientMutId)).toEqual(["a"]);
    o.reject("a");
    expect(o.pendingFor("t1")).toEqual([]);
    o.restore([mut("d", Op.PURGE, "l1", { trashBatchId: "b1" }), mut("c", Op.UPDATE, "t1")]);
    expect(o.pendingForWithBatch("t1", "b1").map((m) => m.clientMutId)).toEqual(["c", "d"]);
  });
});
