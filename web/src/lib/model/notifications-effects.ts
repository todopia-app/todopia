// The notifications controller's effects (M5c §6.1, A15, A19, A35, A36, R16): enable, disable,
// refresh, forget and the click listener's attachment. Lazy: `notifications.svelte.ts` (the shell
// part: the state, `canPrompt`, the zone check) imports this module dynamically, and it is the only
// importer of `lib/push`, so both land in one chunk, `assets/push-[hash].js` (Task 10's shell ruling).
// It imports nothing from the shell part (dependency-cruiser's `no-circular` counts type imports): the
// shared types live here and the shell re-exports them.
import { deviceZone } from "../core/time";
import * as client from "../push";
import type { PushError } from "../push";

export type NotifyError = PushError | "permission_denied" | "push_unsupported" | "cancelled";
export type PushOutcome = { ok: true } | { ok: false; error: NotifyError };

/** The browser APIs the controller reads; `globalThis` unless a test passes its own. */
export interface PushEnv {
  Notification?: { readonly permission: NotificationPermission; requestPermission(): Promise<NotificationPermission> };
  PushManager?: unknown;
  navigator?: {
    readonly serviceWorker?: ServiceWorkerContainer;
    readonly permissions?: { query(d: { name: "notifications" }): Promise<EventTarget> };
    readonly userAgent: string;
  };
  /** The window's `storage` event: another tab wrote or removed the marker (`globalThis` by default). */
  addEventListener?(type: "storage", listener: (e: { readonly key: string | null }) => void): void;
  removeEventListener?(type: "storage", listener: (e: { readonly key: string | null }) => void): void;
}

type Push = typeof client;

/** The controller's options the effects use (structurally `NotificationsOptions`). */
export interface EffectsOptions {
  userId(): string | undefined;
  storedZone(): string | undefined;
  writeZone(zone: string): void;
  /** The push client; a test passes a fake, the app the module itself. */
  load?: () => Promise<Push>;
  zone?: () => string;
}

/** What the effects read and change in the controller (the shell part keeps the state). */
export interface EffectsCore {
  readonly env: PushEnv;
  readonly options: EffectsOptions;
  readonly storage: Storage | undefined;
  /** `"on"` when this browser notifies the signed-in user. */
  readonly state: string;
  permission: NotificationPermission;
  /** A key fetch answered `push_disabled`: kept for the page's life. */
  unavailable: boolean;
  /** The user `tp.push` names, as the page knows it. */
  marker: string | undefined;
  /** A marker write or removal failed: storage no longer says what this page did, so it is not re-read. */
  markerOnlyHere: boolean;
  /** The click listener `listen` was given. */
  readonly onOpen: ((t: { id: string; occurrence?: string }) => void) | undefined;
  reread(): void;
}

export interface Effects {
  /** `asked`: the permission request the shell made synchronously, inside the click's gesture. */
  enable(asked: Promise<NotificationPermission>): Promise<PushOutcome>;
  disable(): Promise<PushOutcome>;
  /** Re-registers the worker and the subscription (A36), then `syncZone`. */
  refresh(): Promise<void>;
  /** Unsubscribes and unregisters, and drops the marker even when the push client cannot load. */
  forget(): Promise<void>;
  /** State `on` and a stored zone other than the device's → `writeZone` (A5); never the network. */
  syncZone(): void;
  /** Attaches the click listener: at once with the push client loaded, else loads it when on (Task 5 review M2). */
  listen(): void;
  /** Detaches the click listener for good (the controller is disposed). */
  dispose(): void;
}

const fail = (error: NotifyError): PushOutcome => ({ ok: false, error });

/** The per-device marker `{userId}`: this browser notifies that user (A15, A40). Read by the shell part, `notifications.svelte.ts`, under the same name. */
const MARKER = "tp.push";

export function createEffects(c: EffectsCore): Effects {
  const o = c.options;
  let push: Push | undefined;
  let attached = false;
  let detach: (() => void) | undefined;
  /** A zone write that did not land, as `stored → device`: not repeated while the stored zone stays (a landed write clears it). */
  let zoneWrite: string | undefined;
  const sw = () => c.env.navigator?.serviceWorker;
  const ua = () => c.env.navigator?.userAgent ?? "";

  async function load(): Promise<Push | undefined> {
    if (!push) {
      try {
        push = await (o.load ?? (async () => client))();
      } catch {
        return undefined; // the chunk did not load (offline): the next call retries
      }
      attach();
    }
    return push;
  }

  function attach(): void {
    const container = sw();
    if (attached || !push || !c.onOpen || !container) return;
    attached = true;
    detach = push.onOpenTask(container, (t) => c.onOpen?.(t));
  }

  /** `userId` → the marker written, `undefined` → removed; blocked storage keeps it for this page only. */
  function mark(userId: string | undefined): void {
    c.marker = userId;
    try {
      if (userId === undefined) c.storage?.removeItem(MARKER);
      else c.storage?.setItem(MARKER, JSON.stringify({ userId }));
      c.markerOnlyHere = false;
    } catch {
      c.markerOnlyHere = true;
    }
  }

  function syncZone(): void {
    if (c.state !== "on") return;
    const stored = o.storedZone();
    const device = (o.zone ?? deviceZone)();
    if (stored === undefined) return;
    if (stored === device) {
      zoneWrite = undefined; // already the device's zone: a later flip by another browser is written again (A5)
      return;
    }
    const write = `${stored} → ${device}`;
    if (write === zoneWrite) return;
    zoneWrite = write;
    o.writeZone(device);
    // A landed write (the store already holds it) needs no guard: the next flip by another browser is
    // written again. The key guards only a write that did not land (e.g. refused, the store unchanged).
    if (o.storedZone() === device) zoneWrite = undefined;
  }

  function keyFailed(error: PushError): PushOutcome {
    if (error === "push_disabled") c.unavailable = true;
    return fail(error);
  }

  async function subscribe(p: Push, key: string): Promise<{ ok: true; keys: client.SubscriptionKeys } | { ok: false; error: NotifyError }> {
    let reg: ServiceWorkerRegistration;
    try {
      reg = await p.registerWorker(sw());
    } catch {
      // `/app/sw.js` did not load, install or activate in time (offline, usually): not the browser's lack of push.
      return { ok: false, error: "network" };
    }
    try {
      return { ok: true, keys: await p.subscribe(reg, key) };
    } catch (e) {
      // NotAllowedError: the permission is gone; anything else: the browser has no usable push service.
      if (e instanceof DOMException && e.name === "NotAllowedError") {
        c.reread();
        return { ok: false, error: "permission_denied" };
      }
      return { ok: false, error: "push_unsupported" };
    }
  }

  return {
    async enable(asked) {
      const p = await asked.catch(() => c.env.Notification?.permission ?? "default");
      c.permission = p;
      if (p === "denied") return fail("permission_denied");
      if (p !== "granted") return fail("cancelled");
      const user = o.userId();
      if (user === undefined) return fail("unauthenticated");
      const m = await load();
      if (!m) return fail("network");
      const key = await m.getKey();
      if (!key.ok) return keyFailed(key.error);
      const sub = await subscribe(m, key.value);
      if (!sub.ok) return sub;
      const r = await m.register(sub.keys, ua());
      if (!r.ok) return r;
      mark(user);
      syncZone(); // after the marker (A5): the zone is written only by a notifying device
      return { ok: true };
    },

    async disable() {
      const m = await load();
      if (!m) return fail("network");
      const endpoint = await m.unsubscribe(undefined, sw()).catch(() => undefined);
      // A failed DELETE leaves a dead row: the push service answers 410 to its next send, which deletes it (A19).
      if (endpoint) await m.revoke(endpoint);
      await m.unregisterWorker(sw()).catch(() => {});
      mark(undefined);
      return { ok: true };
    },

    async refresh() {
      const m = await load();
      if (m) {
        const key = await m.getKey();
        if (!key.ok) keyFailed(key.error);
        else {
          const sub = await subscribe(m, key.value);
          if (sub.ok) await m.register(sub.keys, ua());
        }
      }
      syncZone();
    },

    async forget() {
      const m = await load();
      if (m) {
        await m.unsubscribe(undefined, sw()).catch(() => undefined);
        await m.unregisterWorker(sw()).catch(() => {});
      }
      mark(undefined);
    },

    syncZone,

    dispose() {
      attached = true; // never again
      detach?.();
      detach = undefined;
    },

    listen() {
      if (push) attach();
      else if (c.state === "on") void load();
    },
  };
}
