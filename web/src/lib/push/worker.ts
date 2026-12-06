// The browser side of push (M5c §6.2, A19, A21, R15): the service worker's registration, the push
// subscription, and the messages the worker posts to the app.
import type { SubscriptionKeys } from "./client";

const SCRIPT = "/app/sw.js";
const SCOPE = "/app/";

const container = (): ServiceWorkerContainer | undefined => globalThis.navigator?.serviceWorker;

/** How long a first install may take to activate before `registerWorker` gives up. */
const ACTIVATION_MS = 10_000;

/**
 * Registers `/app/sw.js` for `/app/` (the same registration when it exists) and resolves once it has
 * an activated worker: `register()` resolves while a first install is still running, and
 * `pushManager.subscribe` rejects without an active worker. Rejects when the install fails
 * (redundant) or does not activate within `timeoutMs`.
 */
export async function registerWorker(
  c: ServiceWorkerContainer | undefined = container(),
  timeoutMs = ACTIVATION_MS,
): Promise<ServiceWorkerRegistration> {
  if (!c) throw new Error("no service worker container");
  const reg = await c.register(SCRIPT, { scope: SCOPE });
  await activated(reg, timeoutMs);
  return reg;
}

function activated(reg: ServiceWorkerRegistration, timeoutMs: number): Promise<void> {
  if (reg.active) return Promise.resolve(); // any active worker serves subscribe, an update installing or not
  const worker = reg.installing ?? reg.waiting;
  if (!worker) return Promise.reject(new Error("service worker: no worker to activate"));
  return new Promise((resolve, reject) => {
    const settle = (error?: Error) => {
      clearTimeout(timer);
      worker.removeEventListener("statechange", onChange);
      if (error) reject(error);
      else resolve();
    };
    const onChange = () => {
      if (worker.state === "activated") settle();
      else if (worker.state === "redundant") settle(new Error("service worker: the install failed (redundant)"));
    };
    const timer = setTimeout(() => settle(new Error(`service worker: not activated within ${timeoutMs} ms`)), timeoutMs);
    worker.addEventListener("statechange", onChange);
    onChange(); // already redundant (or activated) when checked: no further statechange will come
  });
}

/** Unregisters the `/app/` registration, if there is one. */
export async function unregisterWorker(c: ServiceWorkerContainer | undefined = container()): Promise<void> {
  const reg = await c?.getRegistration(SCOPE);
  await reg?.unregister();
}

/** Bytes of a base64url (or standard base64, padded or not) string. */
function fromBase64(s: string): Uint8Array<ArrayBuffer> {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/").replace(/=+$/, "");
  const bin = atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** base64url without padding. */
function toBase64url(buf: ArrayBuffer): string {
  let bin = "";
  for (const b of new Uint8Array(buf)) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

function keysOf(s: PushSubscription): SubscriptionKeys {
  const p256dh = s.getKey("p256dh");
  const auth = s.getKey("auth");
  if (!p256dh || !auth) throw new Error("push subscription without keys");
  return { endpoint: s.endpoint, p256dh: toBase64url(p256dh), auth: toBase64url(auth) };
}

/** The existing subscription when its applicationServerKey equals `publicKey`, else a fresh one (A19). */
export async function subscribe(reg: ServiceWorkerRegistration, publicKey: string): Promise<SubscriptionKeys> {
  const key = fromBase64(publicKey);
  const existing = await reg.pushManager.getSubscription();
  if (existing) {
    const had = existing.options.applicationServerKey;
    if (had && sameBytes(new Uint8Array(had), key)) return keysOf(existing);
    // A push service refuses a second key on one registration: drop the old subscription first.
    await existing.unsubscribe();
  }
  return keysOf(await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }));
}

/** Unsubscribes this browser; the endpoint it had, if any. Without `reg`, the `/app/` registration of `c`. */
export async function unsubscribe(
  reg?: ServiceWorkerRegistration,
  c: ServiceWorkerContainer | undefined = container(),
): Promise<string | undefined> {
  const r = reg ?? (await c?.getRegistration(SCOPE));
  const sub = await r?.pushManager.getSubscription();
  if (!sub) return undefined;
  await sub.unsubscribe();
  return sub.endpoint;
}

/** Calls `cb` for each `{type: "tp.openTask", id, occurrence?}` the worker posts (a notification click, A21). */
export function onOpenTask(c: ServiceWorkerContainer, cb: (t: { id: string; occurrence?: string }) => void): () => void {
  const listener = (e: Event) => {
    const d = (e as MessageEvent).data as { type?: unknown; id?: unknown; occurrence?: unknown } | null;
    if (typeof d !== "object" || d === null || d.type !== "tp.openTask" || typeof d.id !== "string" || d.id === "") return;
    cb(typeof d.occurrence === "string" && d.occurrence !== "" ? { id: d.id, occurrence: d.occurrence } : { id: d.id });
  };
  c.addEventListener("message", listener);
  return () => c.removeEventListener("message", listener);
}
