import { describe, expect, it } from "vitest";
import { create, fromBinary, toBinary } from "@bufbuild/protobuf";
import {
  AckSchema,
  ChangeSchema,
  DeltaSchema,
  HelloSchema,
  ServerMessageSchema,
} from "./pb/todopia/sync/v1/sync_pb";
import { EntityKind, ListSchema, Op } from "./pb/todopia/sync/v1/entities_pb";

describe("sync pb", () => {
  it("round-trips Hello", () => {
    const msg = create(HelloSchema, { protocolVersion: 1, clientId: "c1" });
    const out = fromBinary(HelloSchema, toBinary(HelloSchema, msg));
    expect(out.protocolVersion).toBe(1);
    expect(out.clientId).toBe("c1");
  });

  it("decodes the bytes Go produces", () => {
    const goBytes = new Uint8Array([0x08, 0x01, 0x12, 0x02, 0x63, 0x31]);
    const out = fromBinary(HelloSchema, goBytes);
    expect(out.protocolVersion).toBe(1);
    expect(out.clientId).toBe("c1");
    expect(toBinary(HelloSchema, out)).toEqual(goBytes);
  });

  it("round-trips a ServerMessage Delta with a List row", () => {
    const change = create(ChangeSchema, {
      syncId: 5n,
      entity: EntityKind.LIST,
      entityId: "l1",
      op: Op.CREATE,
      row: { case: "list", value: create(ListSchema, { id: "l1", name: "Inbox" }) },
    });
    const msg = create(ServerMessageSchema, {
      msg: {
        case: "delta",
        value: create(DeltaSchema, { workspaceId: "w1", fromSyncId: 4n, toSyncId: 5n, changes: [change] }),
      },
    });
    const out = fromBinary(ServerMessageSchema, toBinary(ServerMessageSchema, msg));
    expect(out.msg.case).toBe("delta");
    if (out.msg.case !== "delta") return;
    const row = out.msg.value.changes[0]!.row;
    expect(row.case).toBe("list");
    if (row.case !== "list") return;
    expect(row.value.name).toBe("Inbox");
    expect(out.msg.value.toSyncId).toBe(5n);
  });

  it("decodes the Ack bytes Go produces", () => {
    const out = fromBinary(AckSchema, new Uint8Array([0x08, 0x07]));
    expect(out.syncId).toBe(7n);
  });
});
