import { create, fromBinary, toBinary } from "@bufbuild/protobuf";
import {
  ArchivePageSchema,
  ClientMessageSchema,
  DeltaSchema,
  PullResponseSchema,
  PushResultSchema,
  PushSchema,
  ServerMessageSchema,
  SnapshotSchema,
  type ArchivePage,
  type Delta,
  type Hello,
  type Push,
  type PushResult,
  type ServerMessage,
  type Snapshot,
} from "../core/pb/todopia/sync/v1/sync_pb";

export type SyncStatus = "offline" | "connecting" | "syncing" | "synced";

/**
 * Wire protocol version this client speaks (11: the life pages' records, ADR 0096; 10: goals (goal and goal_checkin kinds, Task.goal_id), spec 2026-12-13; 9: billing (entitlement, PAYMENT_REQUIRED), ADR 0064; 8: external calendars, ADR 0045; 7: list covers; 6: won't do, ADR 0035; 5: notes, ADR 0030; 4: attachments, ADR 0022). Sent in the WebSocket Hello and
 * as `X-TP-Protocol` on every HTTP sync request; an older one is refused (`UpgradeRequired`, or 426).
 */
export const PROTOCOL_VERSION = 11;

// Spec §4.5 / controller ruling 5. All durations in milliseconds.
export const PING_MS = 25_000; // client Ping cadence (the server closes after 60 s of silence)
export const DEAD_AFTER_MS = 60_000; // no frame received for this long: the link is dead
export const CONNECT_TIMEOUT_MS = 10_000; // socket open + HelloAck
export const PUSH_TIMEOUT_MS = 60_000; // WS push without PushResult: reconnect
export const STABLE_AFTER_MS = 10_000; // caught up and still connected this long: the link counts as healthy
export const POLL_MS = 5_000; // HTTP fallback pull cadence
export const FALLBACK_AFTER = 3; // consecutive WS failures before the HTTP fallback
export const WS_RETRY_IN_FALLBACK_MS = 60_000;
export const OFFLINE_RECHECK_MS = 30_000; // backstop while navigator.onLine === false
export const HTTP_TIMEOUT_MS = 30_000;
export const RETRY_AFTER_DEFAULT_MS = 60_000; // a 429 without a usable Retry-After

/** `min(30 s, 500 ms * 2^n) * (0.5..1.5)`; `random` returns [0, 1). */
export function backoffDelay(n: number, random: () => number = Math.random): number {
  return Math.min(30_000, 500 * 2 ** Math.min(Math.max(n, 0), 20)) * (0.5 + random());
}

export class HttpStatusError extends Error {
  constructor(readonly status: number) {
    super(`HTTP ${status}`);
  }
}

/** A 426 from an HTTP sync request: the server needs protocol `min` (M5d A23). */
export class UpgradeRequiredError extends HttpStatusError {
  constructor(readonly min: number) {
    super(426);
  }
}

/** The `min` of a 426 body `{"error":"upgrade_required","min":4}`; above this client's when unreadable. */
async function upgradeMin(res: Response): Promise<number> {
  try {
    const min = ((await res.json()) as { min?: unknown }).min;
    if (typeof min === "number" && Number.isInteger(min) && min > 0) return min;
  } catch {
    // not JSON
  }
  return PROTOCOL_VERSION + 1;
}

/** A 429: the caller waits `retryAfterMs` (the server's `Retry-After`) before asking again. */
export class RateLimitedError extends Error {
  constructor(readonly retryAfterMs: number) {
    super(`rate limited for ${retryAfterMs} ms`);
  }
}

/**
 * `Retry-After` in delta-seconds (what the server sends), at least 1 s (a `0` would re-ask at once
 * on every 429); anything else waits the default.
 */
export function retryAfterMs(header: string | null): number {
  const s = Number(header?.trim() || NaN);
  return Number.isFinite(s) && s >= 0 ? Math.max(1000, Math.ceil(s * 1000)) : RETRY_AFTER_DEFAULT_MS;
}

export interface TransportHandlers {
  /** Runs before every connection attempt; may fetch a bootstrap. A throw counts as a failure. */
  prepare(): Promise<void>;
  /** A fresh Hello for a WebSocket attempt (cursor read at call time). */
  hello(): Hello;
  /** Current cursor, for HTTP pulls. */
  cursor(): bigint;
  status(s: SyncStatus): void;
  /** The link accepts pushes (HelloAck received, or an HTTP polling cycle started). */
  open(mode: "ws" | "http"): void;
  /** The link was lost or replaced: whatever was in flight is gone. */
  close(): void;
  delta(d: Delta): void;
  /** ResetRequired from the WebSocket or a 409 from pull: the engine must re-bootstrap. */
  reset(): void;
  upgradeRequired(minProtocolVersion: number): void;
  authError(): void;
  /** 403 / 404 from an HTTP call: not a member / unknown workspace. */
  accessError(status: 403 | 404): void;
}

export interface TransportOptions {
  baseUrl: string;
  workspaceId: string;
  connect: (url: string) => WebSocket;
  fetch: typeof fetch;
  now: () => number;
  random: () => number;
}

// stable: a healthy connection (caught up, up for STABLE_AFTER_MS) ended; failed: it never got
// established or died young (counts for backoff and the fallback); restart: reconnect at once
// (reset, stop, or a switch between WS and HTTP).
type SessionEnd = "stable" | "failed" | "restart";

const WS_OPEN = 1;
/** Server close code for a revoked session (spec M1b §4.4); handled like an HTTP 401. */
const CLOSE_UNAUTHENTICATED = 4401;

function offlineNow(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

/**
 * Connectivity: one WebSocket with jittered reconnect, heartbeat and a dead-link watchdog, or,
 * after repeated WebSocket failures, an HTTP fallback (push via POST, pull via polling, with a WS
 * retry every minute). It knows the wire format but nothing about entities; the engine drives it
 * through `TransportHandlers`.
 *
 * Browsers hide the HTTP status of a failed WebSocket upgrade, so a 401 is only visible on an HTTP
 * request: the bootstrap, or the fallback's pull/push (reached after 3 failed WS attempts). A
 * session revoked while (or just after) the socket opens is closed by the server with code 4401,
 * which is handled exactly like a 401.
 */
export class Transport {
  readonly #o: TransportOptions;
  readonly #h: TransportHandlers;
  #running = false;
  #gen = 0;
  #loop: Promise<void> = Promise.resolve();
  #abort = new AbortController();
  #mode: "ws" | "http" = "ws";
  #failures = 0; // consecutive failed WS attempts
  #attempt = 0; // backoff exponent
  #lastWsTry = 0;
  #wake: (() => void) | null = null;
  #endSession: ((end: "failed" | "restart") => void) | null = null;
  #restart = false;
  #resets = 0; // consecutive resets without a successful sync in between
  #pushWs: ((p: Push) => Promise<PushResult>) | null = null;
  #httpOpen = false;
  #httpCtl: AbortController | null = null; // aborts a POST when the HTTP session ends
  #forceFail = false;
  #listening = false;

  constructor(opts: TransportOptions, handlers: TransportHandlers) {
    this.#o = opts;
    this.#h = handlers;
  }

  get mode(): "ws" | "http" {
    return this.#mode;
  }

  /** Begin (or, after an auth failure or upgrade-required halt, resume) connecting. Idempotent. */
  start(): void {
    if (this.#running) return;
    this.#running = true;
    const gen = ++this.#gen;
    this.#abort = new AbortController();
    this.#restart = false;
    this.#failures = 0;
    this.#attempt = 0;
    this.#mode = "ws";
    if (!this.#listening && typeof globalThis.addEventListener === "function") {
      globalThis.addEventListener("online", this.#onOnline);
      this.#listening = true;
    }
    this.#loop = this.#run(gen);
  }

  /** Stop everything and wait for the loop to exit. Safe to call twice. */
  async stop(): Promise<void> {
    this.#halt();
    if (this.#listening) {
      globalThis.removeEventListener("online", this.#onOnline);
      this.#listening = false;
    }
    await this.#loop;
  }

  /** Drop the current link and reconnect right away (no backoff, not counted as a failure). */
  restart(): void {
    if (!this.#running) return;
    this.#restart = true;
    this.#endSession?.("restart");
    this.#wake?.();
  }

  /**
   * The engine got a malformed answer: count it as a failure and reconnect with backoff.
   */
  fail(): void {
    if (!this.#running) return;
    if (this.#endSession) this.#endSession("failed");
    else {
      this.#forceFail = true;
      this.#wake?.();
    }
  }

  /** Send a push on the current link; resolves with its result, rejects if the link goes away. */
  push(p: Push): Promise<PushResult> {
    if (!this.#running) return Promise.reject(new Error("transport stopped"));
    if (this.#pushWs) return this.#pushWs(p);
    if (this.#httpOpen) return this.#pushHttp(p);
    return Promise.reject(new Error("not connected"));
  }

  async bootstrap(): Promise<Snapshot> {
    const res = await this.#http(`/sync/bootstrap?ws=${encodeURIComponent(this.#o.workspaceId)}`);
    if (res.status !== 200) throw new HttpStatusError(res.status);
    return fromBinary(SnapshotSchema, new Uint8Array(await res.arrayBuffer()));
  }

  /**
   * One page of the device archive (`GET /sync/archive`, kind `done`; ADR 0014); `cursor` is empty
   * for the first page. 401 / 403 / 404 halt the transport like any HTTP call, then throw; a 429
   * throws `RateLimitedError`; any other failure throws. Aborted by `stop()` and by a halt.
   */
  async archive(cursor: string): Promise<ArchivePage> {
    const ws = encodeURIComponent(this.#o.workspaceId);
    let res: Response;
    try {
      res = await this.#http(`/sync/archive?ws=${ws}&kind=done&cursor=${encodeURIComponent(cursor)}`);
    } catch (e) {
      if (e instanceof HttpStatusError) this.#fatal(e);
      throw e;
    }
    if (res.status === 429) throw new RateLimitedError(retryAfterMs(res.headers.get("Retry-After")));
    if (res.status !== 200) {
      this.#fatal(res.status);
      throw new HttpStatusError(res.status);
    }
    return fromBinary(ArchivePageSchema, new Uint8Array(await res.arrayBuffer()));
  }

  #halt(): void {
    if (!this.#running) return;
    this.#running = false;
    this.#gen++;
    this.#abort.abort();
    this.#endSession?.("restart");
    this.#wake?.();
  }

  #live(gen: number): boolean {
    return this.#running && gen === this.#gen;
  }

  readonly #onOnline = () => {
    this.#attempt = 0;
    this.#wake?.();
  };

  #sleep(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        if (this.#wake === done) this.#wake = null;
        resolve();
      };
      const timer = setTimeout(done, ms);
      this.#wake = done;
    });
  }

  /**
   * 401 / 403 / 404, or a 426 (`UpgradeRequiredError`): retrying cannot help. Stop until `start()` is
   * called again; a 426 takes the WebSocket `UpgradeRequired` path.
   */
  #fatal(e: number | HttpStatusError): boolean {
    const status = typeof e === "number" ? e : e.status;
    if (e instanceof UpgradeRequiredError) {
      if (!this.#running) return true;
      this.#halt();
      this.#h.status("offline");
      this.#h.upgradeRequired(e.min);
      return true;
    }
    if (status !== 401 && status !== 403 && status !== 404) return false;
    if (!this.#running) return true;
    this.#halt();
    this.#h.status("offline");
    if (status === 401) this.#h.authError();
    else this.#h.accessError(status);
    return true;
  }

  async #run(gen: number): Promise<void> {
    while (this.#live(gen)) {
      if (offlineNow()) {
        this.#h.status("offline");
        await this.#sleep(OFFLINE_RECHECK_MS);
        continue;
      }
      // In the fallback, one WebSocket attempt per minute, whether or not the polls succeed.
      if (this.#mode === "http" && this.#wsRetryDue()) {
        this.#lastWsTry = this.#o.now();
        this.#mode = "ws";
      }
      this.#h.status("connecting");
      const wasWs = this.#mode === "ws";
      let end: SessionEnd = "failed";
      try {
        await this.#h.prepare();
        if (!this.#live(gen)) break;
        end = this.#mode === "http" ? await this.#httpSession(gen) : await this.#wsSession(gen);
      } catch (e) {
        if (!this.#live(gen)) break;
        if (e instanceof HttpStatusError && this.#fatal(e)) return;
        end = "failed";
      }
      if (!this.#live(gen)) break;
      if (this.#restart || end === "restart") {
        this.#restart = false;
        // A server that keeps answering ResetRequired must not turn this into a hot loop.
        if (this.#resets >= 2) await this.#sleep(backoffDelay(this.#resets - 2, this.#o.random));
        continue;
      }
      // The third failed WS attempt, or a failed WS retry inside the fallback: go straight to HTTP.
      if (wasWs && end === "failed" && this.#mode === "http") continue;
      this.#h.status(offlineNow() ? "offline" : "connecting");
      await this.#sleep(backoffDelay(end === "stable" ? 0 : this.#attempt++, this.#o.random));
    }
  }

  // ---- WebSocket ----

  #wsUrl(): string {
    const u = this.#url("/sync/ws");
    u.protocol = u.protocol === "https:" ? "wss:" : "ws:";
    return u.toString();
  }

  #url(path: string): URL {
    const loc = (globalThis as { location?: { href: string } }).location?.href;
    const root = new URL(this.#o.baseUrl || "/", loc ?? "http://localhost/");
    return new URL(root.pathname.replace(/\/+$/, "") + path, root);
  }

  #wsSession(gen: number): Promise<SessionEnd> {
    const o = this.#o;
    return new Promise<SessionEnd>((resolve) => {
      let ws: WebSocket;
      try {
        ws = o.connect(this.#wsUrl());
      } catch {
        this.#noteFailure();
        resolve("failed");
        return;
      }
      ws.binaryType = "arraybuffer";
      let acked = false;
      let caughtUp = false;
      let stable = false;
      let opened = false;
      let finished = false;
      let lastRecv = o.now();
      let pingTimer: ReturnType<typeof setInterval> | undefined;
      let stableTimer: ReturnType<typeof setTimeout> | undefined;
      let pending: {
        resolve: (r: PushResult) => void;
        reject: (e: Error) => void;
        timer: ReturnType<typeof setTimeout>;
      } | null = null;

      const connectTimer = setTimeout(() => finish("failed"), CONNECT_TIMEOUT_MS);

      const sendFrame = (msg: Parameters<typeof create<typeof ClientMessageSchema>>[1]) => {
        ws.send(toBinary(ClientMessageSchema, create(ClientMessageSchema, msg)));
      };

      const finish = (end: "failed" | "restart") => {
        if (finished) return;
        finished = true;
        clearTimeout(connectTimer);
        clearTimeout(stableTimer);
        clearInterval(pingTimer);
        if (this.#endSession === finish) this.#endSession = null;
        if (this.#pushWs === pushWs) this.#pushWs = null;
        if (acked) this.#h.close();
        if (pending) {
          clearTimeout(pending.timer);
          pending.reject(new Error("connection lost"));
          pending = null;
        }
        let result: SessionEnd = end;
        if (end === "failed") {
          if (stable) result = "stable";
          else this.#noteFailure(); // never established, or died young
        }
        try {
          if (ws.readyState !== 3) ws.close();
        } catch {
          // already closing
        }
        resolve(result);
      };

      const pushWs = (p: Push): Promise<PushResult> => {
        if (pending) return Promise.reject(new Error("push already in flight"));
        if (!acked || finished || ws.readyState !== WS_OPEN) {
          return Promise.reject(new Error("not connected"));
        }
        return new Promise<PushResult>((res, rej) => {
          const timer = setTimeout(() => finish("failed"), PUSH_TIMEOUT_MS);
          pending = { resolve: res, reject: rej, timer };
          try {
            sendFrame({ msg: { case: "push", value: p } });
          } catch (e) {
            clearTimeout(timer);
            pending = null;
            rej(e instanceof Error ? e : new Error(String(e)));
          }
        });
      };

      const onMessage = (ev: Event) => {
        if (finished) return;
        lastRecv = o.now();
        const data = (ev as MessageEvent).data;
        let m: ServerMessage;
        try {
          if (!(data instanceof ArrayBuffer)) throw new Error("non-binary frame");
          m = fromBinary(ServerMessageSchema, new Uint8Array(data));
        } catch {
          finish("failed");
          return;
        }
        switch (m.msg.case) {
          case "helloAck":
            if (acked) return;
            acked = true;
            clearTimeout(connectTimer);
            this.#pushWs = pushWs;
            this.#h.status("syncing");
            pingTimer = setInterval(() => {
              if (o.now() - lastRecv >= DEAD_AFTER_MS) {
                finish("failed");
                return;
              }
              try {
                sendFrame({ msg: { case: "ping", value: {} } });
              } catch {
                finish("failed");
              }
            }, PING_MS);
            this.#h.open("ws");
            break;
          case "delta":
            if (!acked) return;
            this.#h.delta(m.msg.value);
            if (finished) return; // the engine dropped the link (gap)
            if (m.msg.value.caughtUp) {
              if (!caughtUp) {
                caughtUp = true;
                this.#resets = 0;
                // Only a link that stays up after catching up resets the backoff.
                stableTimer = setTimeout(() => {
                  stable = true;
                  this.#failures = 0;
                  this.#attempt = 0;
                  this.#mode = "ws";
                }, STABLE_AFTER_MS);
              }
              this.#h.status("synced");
            }
            break;
          case "pushResult":
            if (pending) {
              clearTimeout(pending.timer);
              const p = pending;
              pending = null;
              p.resolve(m.msg.value);
            }
            break;
          case "resetRequired":
            this.#resets++;
            this.#h.reset();
            this.#restart = true;
            finish("restart");
            break;
          case "upgradeRequired": {
            const min = m.msg.value.minProtocolVersion;
            finish("restart");
            this.#halt();
            this.#h.status("offline");
            this.#h.upgradeRequired(min);
            break;
          }
          default:
            break; // pong and unknown frames only refresh lastRecv
        }
      };

      this.#endSession = finish;
      ws.addEventListener("open", () => {
        opened = true;
        if (!this.#live(gen)) {
          finish("restart");
          return;
        }
        try {
          sendFrame({ msg: { case: "hello", value: this.#h.hello() } });
        } catch {
          finish("failed");
        }
      });
      ws.addEventListener("message", onMessage);
      ws.addEventListener("close", (ev) => {
        // The server closes with policy violation "forbidden" when the user is not a member of
        // the workspace: the same verdict as an HTTP 403, so halt instead of backing off.
        // 4401 means the session was revoked (sign-out elsewhere, password reset): an HTTP 401.
        const { code, reason } = ev as CloseEvent;
        if (code === 1008 && reason === "forbidden") {
          finish("restart");
          this.#fatal(403);
          return;
        }
        if (code === CLOSE_UNAUTHENTICATED) {
          finish("restart");
          this.#fatal(401);
          return;
        }
        finish("failed");
      });
      ws.addEventListener("error", () => {
        if (!opened) finish("failed");
      });
    });
  }

  #wsRetryDue(): boolean {
    return this.#o.now() - this.#lastWsTry >= WS_RETRY_IN_FALLBACK_MS;
  }

  #noteFailure(): void {
    this.#failures++;
    if (this.#failures >= FALLBACK_AFTER && this.#mode === "ws") {
      this.#mode = "http";
      this.#lastWsTry = this.#o.now();
    }
  }

  // ---- HTTP fallback ----

  async #http(path: string, init: RequestInit = {}, extra?: AbortSignal): Promise<Response> {
    const ctl = new AbortController();
    const onAbort = () => ctl.abort();
    const signals = extra ? [this.#abort.signal, extra] : [this.#abort.signal];
    for (const sig of signals) {
      sig.addEventListener("abort", onAbort);
      if (sig.aborted) ctl.abort();
    }
    const timer = setTimeout(() => ctl.abort(), HTTP_TIMEOUT_MS);
    try {
      const res = await this.#o.fetch(this.#url(path).toString(), {
        ...init,
        headers: {
          Accept: "application/x-protobuf",
          "X-TP-Protocol": String(PROTOCOL_VERSION),
          ...(init.headers as Record<string, string>),
        },
        signal: ctl.signal,
      });
      if (res.status === 401) throw new HttpStatusError(401);
      if (res.status === 426) throw new UpgradeRequiredError(await upgradeMin(res));
      // 409 (pull: reset) and 429 (archive: its Retry-After) are the caller's to read.
      if (!res.ok && res.status !== 409 && res.status !== 429) throw new HttpStatusError(res.status);
      return res;
    } finally {
      clearTimeout(timer);
      for (const sig of signals) sig.removeEventListener("abort", onAbort);
    }
  }

  async #pushHttp(p: Push): Promise<PushResult> {
    const sig = this.#httpCtl?.signal; // the session this POST belongs to (it may be replaced by the time we fail)
    try {
      const res = await this.#http(
        `/sync/push?ws=${encodeURIComponent(this.#o.workspaceId)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/x-protobuf" },
          body: toBinary(PushSchema, p) as BodyInit,
        },
        sig,
      );
      if (res.status !== 200) throw new HttpStatusError(res.status);
      return fromBinary(PushResultSchema, new Uint8Array(await res.arrayBuffer()));
    } catch (e) {
      // After a fatal halt (this call's own 401/403/404, or the poll's, which aborts this POST's
      // session signal) or any other abort of the signal this POST was started with, the session
      // already reported its final status: do not overwrite it.
      const fatal = e instanceof HttpStatusError && this.#fatal(e);
      if (!fatal && this.#running && !sig?.aborted) {
        this.#h.status(offlineNow() ? "offline" : "connecting");
      }
      throw e;
    }
  }

  async #httpSession(gen: number): Promise<SessionEnd> {
    const session = (this.#httpCtl = new AbortController());
    try {
      for (;;) {
        this.#httpOpen = true;
        this.#h.open("http");
        const since = this.#h.cursor();
        const res = await this.#http(
          `/sync/pull?ws=${encodeURIComponent(this.#o.workspaceId)}&since=${since}`,
        );
        if (!this.#live(gen) || this.#restart) return "restart";
        if (res.status === 409) {
          this.#resets++;
          this.#h.reset();
          return "restart";
        }
        if (res.status !== 200) throw new HttpStatusError(res.status);
        const pull = fromBinary(PullResponseSchema, new Uint8Array(await res.arrayBuffer()));
        if (!this.#live(gen) || this.#restart) return "restart";
        if (pull.changes.length > 0 || pull.toSyncId > since) {
          this.#h.delta(
            create(DeltaSchema, {
              workspaceId: this.#o.workspaceId,
              fromSyncId: since,
              toSyncId: pull.toSyncId,
              changes: pull.changes,
            }),
          );
        }
        if (pull.hasMore) {
          this.#h.status("syncing");
          continue;
        }
        // Only a complete pull proves the server is reachable and in step.
        this.#attempt = 0;
        this.#resets = 0;
        this.#h.status("synced");
        await this.#sleep(POLL_MS);
        if (!this.#live(gen) || this.#restart) return "restart";
        if (this.#forceFail) {
          this.#forceFail = false;
          return "failed";
        }
        if (this.#wsRetryDue()) return "restart"; // the loop switches to one WebSocket attempt
      }
    } finally {
      this.#httpOpen = false;
      // A POST still in flight must not outlive the session: the next link would otherwise push
      // a second batch concurrently.
      session.abort();
      if (this.#httpCtl === session) this.#httpCtl = null;
      this.#h.close();
    }
  }
}
