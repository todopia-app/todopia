import { create } from "@bufbuild/protobuf";
import { uuidv7 } from "../core/id";
import { EntityKind, LifeRecordSchema, Op } from "../core/pb/todopia/sync/v1/entities_pb";
import { MutationSchema, type Mutation } from "../core/pb/todopia/sync/v1/sync_pb";

// Builders of the life pages' records (ADR 0096), mirrors of `server/internal/sync/entity/life_record.go`: `collection`,
// `key` and `data` on CREATE, `data` alone on UPDATE, and a PURGE as the only delete. `clientMutId` stays empty for the
// command runner.

/** The server's limit of `data`, in bytes of UTF-8. */
export const MAX_DATA_BYTES = 131_072;

export function createRecord(collection: string, key: string, data: string, id = uuidv7()): Mutation {
  const value = create(LifeRecordSchema, { id, collection, key, data });
  return create(MutationSchema, {
    clientMutId: "",
    id,
    entity: EntityKind.LIFE_RECORD,
    op: Op.CREATE,
    patch: { case: "lifeRecord", value },
    mask: { paths: ["collection", "key", "data"] },
  });
}

export function updateRecord(id: string, data: string): Mutation {
  return create(MutationSchema, {
    clientMutId: "",
    id,
    entity: EntityKind.LIFE_RECORD,
    op: Op.UPDATE,
    patch: { case: "lifeRecord", value: create(LifeRecordSchema, { id, data }) },
    mask: { paths: ["data"] },
  });
}

export function purgeRecord(id: string): Mutation {
  return create(MutationSchema, { clientMutId: "", id, entity: EntityKind.LIFE_RECORD, op: Op.PURGE });
}
