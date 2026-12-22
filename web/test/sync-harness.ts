import { create, fromBinary, toBinary } from "@bufbuild/protobuf";
import type { MessageInitShape } from "@bufbuild/protobuf";
import { IDBFactory } from "fake-indexeddb";
import { vi } from "vitest";
import {
  ArchivePageSchema,
  ClientMessageSchema,
  DeltaSchema,
  PullResponseSchema,
  PushResultSchema,
  PushSchema,
  ServerMessageSchema,
  SnapshotSchema,
  type ClientMessage,
  type Push,
  type PushResult,
} from "../src/lib/core/pb/todopia/sync/v1/sync_pb";
import { createSyncEngine, type SyncEngine, type SyncEngineOptions } from "../src/lib/sync";

// Test doubles for the sync engine: a scriptable WebSocket and an HTTP backend behind `fetch`.

export class FakeWS extends EventTarget {
  readyState = 0;
  binaryType = "blob";
  readonly sent: ClientMessage[] = [];
  readonly frameBytes: number[] = [];
  closeCalls = 0;

  constructor(readonly url: string) {
    super();
  }

  send(data: Uint8Array): void {
    this.frameBytes.push(data.byteLength);
    this.sent.push(fromBinary(ClientMessageSchema, data));
  }

  close(): void {
    this.closeCalls++;
    if (this.readyState === 3) return;
    this.readyState = 3;
    queueMicrotask(() => this.dispatchEvent(new Event("close")));
  }

  // ---- test controls ----
  open(): void {
    this.readyState = 1;
    this.dispatchEvent(new Event("open"));
  }

  receive(init: MessageInitShape<typeof ServerMessageSchema>): void {
    const bytes = toBinary(ServerMessageSchema, create(ServerMessageSchema, init));
    const data = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    this.dispatchEvent(Object.assign(new Event("message"), { data }));
  }

  /** Fail the way a refused upgrade does: error, then close, never opened. */
  fail(): void {
    this.readyState = 3;
    this.dispatchEvent(new Event("error"));
    this.dispatchEvent(new Event("close"));
  }

  /** The peer went away; `code`/`reason` are the close frame's, when it sent one. */
  drop(code = 1006, reason = ""): void {
    this.readyState = 3;
    this.dispatchEvent(Object.assign(new Event("close"), { code, reason }));
  }

  pushes(): Push[] {
    return this.sent.flatMap((m) => (m.msg.case === "push" ? [m.msg.value] : []));
  }

  pings(): number {
    return this.sent.filter((m) => m.msg.case === "ping").length;
  }
}

/**
 * One answer of GET /sync/archive: a page (status 200 by default), or another status with its
 * headers (a 429's `Retry-After`). `gate` holds the answer until it settles (a page racing a delta
 * or a reset).
 */
export interface ArchiveReply {
  status?: number;
  headers?: Record<string, string>;
  page?: MessageInitShape<typeof ArchivePageSchema>;
  gate?: Promise<unknown>;
}

export interface FakeServer {
  snapshot: MessageInitShape<typeof SnapshotSchema>;
  /**
   * GET /sync/archive answers, taken in order, one per request; once the list is empty every
   * request gets an empty last page (`next_cursor` empty).
   */
  archive: ArchiveReply[];
  /** The `cursor` of every GET /sync/archive, in order. */
  archiveCursors: string[];
  /** Handler for GET /sync/pull; return a Response to override. */
  pull: (since: bigint) => MessageInitShape<typeof PullResponseSchema> | Response;
  push: (p: Push) => PushResult | Response;
  bootstrapStatus: number;
  requests: string[];
}

function protoResponse(bytes: Uint8Array, status = 200): Response {
  return new Response(bytes as BodyInit, {
    status,
    headers: { "Content-Type": "application/x-protobuf" },
  });
}

export function fakeServer(): FakeServer {
  return {
    snapshot: { syncId: 1n },
    archive: [],
    archiveCursors: [],
    pull: () => ({ toSyncId: 0n, changes: [], hasMore: false }),
    push: (p) =>
      create(PushResultSchema, {
        workspaceId: p.workspaceId,
        results: p.mutations.map((m) => ({
          clientMutId: m.clientMutId,
          result: { case: "ack" as const, value: { syncId: 100n } },
        })),
      }),
    bootstrapStatus: 200,
    requests: [],
  };
}

export function fakeFetch(srv: FakeServer): typeof fetch {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    srv.requests.push(`${method} ${url.pathname}`);
    if (url.pathname === "/sync/bootstrap") {
      if (srv.bootstrapStatus !== 200) return new Response("no", { status: srv.bootstrapStatus });
      return protoResponse(toBinary(SnapshotSchema, create(SnapshotSchema, srv.snapshot)));
    }
    if (url.pathname === "/sync/archive") {
      srv.archiveCursors.push(url.searchParams.get("cursor") ?? "");
      const r = srv.archive.shift() ?? {};
      if (r.gate) {
        // Like a real fetch, an abort (the transport stopping) ends the wait.
        const signal = init?.signal;
        await Promise.race([
          r.gate,
          new Promise((_, reject) => {
            const abort = () => reject(new DOMException("aborted", "AbortError"));
            if (signal?.aborted) abort();
            signal?.addEventListener("abort", abort);
          }),
        ]);
      }
      const status = r.status ?? 200;
      if (status !== 200) return new Response("no", { status, headers: r.headers });
      return protoResponse(toBinary(ArchivePageSchema, create(ArchivePageSchema, r.page ?? {})));
    }
    if (url.pathname === "/sync/pull") {
      const r = srv.pull(BigInt(url.searchParams.get("since") ?? "0"));
      if (r instanceof Response) return r;
      return protoResponse(toBinary(PullResponseSchema, create(PullResponseSchema, r)));
    }
    if (url.pathname === "/sync/push") {
      const p = fromBinary(PushSchema, new Uint8Array(init?.body as Uint8Array));
      const r = srv.push(p);
      if (r instanceof Response) return r;
      return protoResponse(toBinary(PushResultSchema, r));
    }
    return new Response("nope", { status: 404 });
  }) as unknown as typeof fetch;
}

export interface Env {
  engine: SyncEngine;
  srv: FakeServer;
  factory: IDBFactory;
  sockets: FakeWS[];
  opts: SyncEngineOptions;
}

export function makeEnv(over: Partial<SyncEngineOptions> = {}, srv = fakeServer()): Env {
  const sockets: FakeWS[] = [];
  const opts: SyncEngineOptions = {
    workspaceId: "w",
    baseUrl: "http://test",
    storage: new IDBFactory(),
    connect: (url) => {
      const ws = new FakeWS(url);
      sockets.push(ws);
      return ws as unknown as WebSocket;
    },
    fetch: fakeFetch(srv),
    random: () => 0.5, // jitter factor exactly 1
    ...over,
  };
  return { engine: createSyncEngine(opts), srv, factory: opts.storage!, sockets, opts };
}

/** An engine that holds `rows` and no server (ADR 0042), for a test that needs a real store of many rows at once. The caller stops it. */
export async function localEngine(rows: MessageInitShape<typeof SnapshotSchema>): Promise<SyncEngine> {
  const engine = createSyncEngine({ workspaceId: "w", baseUrl: "", local: { snapshot: create(SnapshotSchema, { syncId: 1n, ...rows }) } });
  await engine.start();
  return engine;
}

/** Let promises, fake-indexeddb (setImmediate) and fake timers run. */
export async function flush(rounds = 6): Promise<void> {
  for (let i = 0; i < rounds; i++) {
    await new Promise<void>((r) => setImmediate(r));
    await vi.advanceTimersByTimeAsync(0);
  }
}

export async function until(cond: () => boolean, what = "condition"): Promise<void> {
  for (let i = 0; i < 400; i++) {
    if (cond()) return;
    await flush(1);
  }
  throw new Error(`timed out waiting for ${what}`);
}

/** Wait for the n-th socket, open it and answer its Hello with a HelloAck. */
export async function connectSocket(env: Env, n = 0, waitMs = 0): Promise<FakeWS> {
  if (waitMs > 0) await vi.advanceTimersByTimeAsync(waitMs);
  await until(() => env.sockets.length > n, `socket #${n}`);
  const ws = env.sockets[n]!;
  ws.open();
  await until(() => ws.sent.some((m) => m.msg.case === "hello"), "hello");
  ws.receive({ msg: { case: "helloAck", value: { protocolVersion: 1 } } });
  await flush(2);
  return ws;
}

export function deltaMsg(
  from: bigint,
  to: bigint,
  changes: MessageInitShape<typeof DeltaSchema>["changes"],
  caughtUp = false,
): MessageInitShape<typeof ServerMessageSchema> {
  return { msg: { case: "delta", value: { workspaceId: "w", fromSyncId: from, toSyncId: to, changes, caughtUp } } };
}

export function ackResult(ws: FakeWS, syncId: bigint, nth = ws.pushes().length - 1): void {
  const p = ws.pushes()[nth]!;
  ws.receive({
    msg: {
      case: "pushResult",
      value: {
        workspaceId: "w",
        results: p.mutations.map((m) => ({
          clientMutId: m.clientMutId,
          result: { case: "ack" as const, value: { syncId } },
        })),
      },
    },
  });
}

/** The empty `caught_up` delta the server sends when a catch-up had nothing to deliver. */
export function caughtUp(ws: FakeWS, at: bigint): void {
  ws.receive(deltaMsg(at, at, [], true));
}
