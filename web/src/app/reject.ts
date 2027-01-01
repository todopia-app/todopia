import { t } from "../lib/core/i18n";
import { EntityKind, Op, RejectCode } from "../lib/core/pb/todopia/sync/v1/entities_pb";
import type { RejectInfo } from "../lib/sync";
import { createLazyChunk } from "./editor-chunk";

// The reject notices' texts are the lazy `messages` chunk's (shell cuts 2026-11-23; the shell keeps `notice-messages.ts`),
// preloaded when the shell is idle (`Shell`): a reject before it has landed says the generic sentence.
const messages = createLazyChunk(() => import("../lib/commands/messages"));

/** Loads the messages chunk once (the idle preload); a failed import is not kept, so the next call retries. */
export const loadMessages = messages.load;

/** What a reject notice says until the messages chunk has loaded (the text of `RejectCode.UNSPECIFIED`). */
const GENERIC = t("The server rejected a change.");

/**
 * The notice for a rejected mutation (the runner's `rejectMessage` option), `undefined` for none.
 * A `task_tag` PURGE rejected `NOT_FOUND` needs none: another device removed the tag first, so the
 * wanted state holds (spec M2c §6.1, Review Focus 4).
 */
export function rejectNotice(r: RejectInfo): string | undefined {
  const m = r.mutation;
  if (m.entity === EntityKind.TASK_TAG && m.op === Op.PURGE && r.code === RejectCode.NOT_FOUND) return undefined;
  return messages.loaded()?.rejectMessage(r.code) ?? GENERIC;
}
