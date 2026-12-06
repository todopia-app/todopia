import type { CoreResult, IndexDoc } from "./index-core";

/** Messages between the client (main thread) and the index worker (spec M4a §7.2, M4b §6.1). */

export type { IndexDoc };

/** `upsert` documents carry the RAW markdown `description` (the worker reduces it with
 *  `plainText`, so the main thread never parses it) and tag ids; the worker names them. */
export type ToWorker =
  | { type: "upsert"; docs: IndexDoc[] }
  | { type: "remove"; ids: string[] }
  | { type: "tags"; set: { id: string; name: string }[]; remove: string[] }
  | { type: "links"; on: { taskId: string; tagId: string }[]; off: { taskId: string; tagId: string }[] }
  | { type: "dropArchived" }
  | { type: "query"; seq: number; text: string; tags: string[][]; open: number; done: number };

export type FromWorker = { type: "result"; seq: number } & CoreResult;
