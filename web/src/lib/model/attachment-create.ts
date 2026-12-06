import { create } from "@bufbuild/protobuf";
import type { AttachmentKind } from "../core/pb/todopia/sync/v1/entities_pb";
import { MutationSchema, type Mutation } from "../core/pb/todopia/sync/v1/sync_pb";
import { ENTITY_ATTACHMENT, OP_CREATE } from "./attachment";

// The CREATE of an attachment (M5d spec §4.1, §6.1, ADR 0022). Lazy like `attachment.ts`: the
// `attachment.create` command builds it through `ctx.attachments.mutation` (the controller's effects,
// R-S1). The patch is a plain init (`create` builds the nested message): no `AttachmentSchema` import
// from the shell's shared chunk. `clientMutId` is left to the command runner.

/** The client's CREATE fields of an attachment (the rest is server-written). */
export interface NewAttachment {
  id: string;
  taskId: string;
  kind: AttachmentKind;
  name: string;
  mime: string;
  sizeBytes: number;
  /** Audio only. */
  durationMs?: number;
  /** Audio only: 48 peaks. */
  waveform?: Uint8Array;
}

/** The CREATE mutation of an attachment; masks exactly `entity/attachment.go`'s create-only fields it sets. */
export function createAttachment(n: NewAttachment): Mutation {
  const paths = ["task_id", "kind", "name", "mime", "size_bytes"];
  if (n.durationMs !== undefined) paths.push("duration_ms");
  if (n.waveform !== undefined) paths.push("waveform");
  return create(MutationSchema, {
    clientMutId: "",
    id: n.id,
    entity: ENTITY_ATTACHMENT,
    op: OP_CREATE,
    patch: {
      case: "attachment",
      value: {
        id: n.id,
        taskId: n.taskId,
        kind: n.kind,
        name: n.name,
        mime: n.mime,
        sizeBytes: BigInt(n.sizeBytes),
        durationMs: n.durationMs ?? 0,
        waveform: n.waveform ?? new Uint8Array(),
      },
    },
    mask: { paths },
  });
}
