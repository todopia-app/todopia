import { afterEach, describe, expect, it, vi } from "vitest";
import type { PushError, PushResult, SubscriptionKeys } from "../push";
import { createNotifications, type NotificationsOptions, type PushEnv } from "./notifications.svelte";

class MemoryStorage implements Storage {
  #m = new Map<string, string>();
  get length() {
    return this.#m.size;
  }
  clear() {
    this.#m.clear();
  }
  getItem(k: string) {
    return this.#m.get(k) ?? null;
  }
  key(i: number) {
    return [...this.#m.keys()][i] ?? null;
  }
  removeItem(k: string) {
    this.#m.delete(k);
  }
  setItem(k: string, v: string) {
    this.#m.set(k, v);
  }
}

const KEYS: SubscriptionKeys = { endpoint: "https://fcm.googleapis.com/fcm/send/abc", p256dh: "p", auth: "a" };
const ok = <T>(value: T): PushResult<T> => ({ ok: true, value });
const fail = <T>(error: PushError): PushResult<T> => ({ ok: false, error });

/** The browser: Notification, PushManager, navigator.serviceWorker / permissions / userAgent. */
function fakeEnv(o: { permission?: NotificationPermission; answer?: NotificationPermission; push?: boolean; permissions?: boolean } = {}) {
  const log: string[] = [];
  const status = new EventTarget();
  const Notification = {
    permission: o.permission ?? "default",
    requestPermission: vi.fn(() => {
      log.push("requestPermission");
      return Promise.resolve().then(() => {
        Notification.permission = o.answer ?? "granted";
        return Notification.permission;
      });
    }),
  };
  const serviceWorker = new EventTarget() as unknown as ServiceWorkerContainer;
  /** The window: the `storage` events another tab's writes fire here. */
  const win = new EventTarget();
  const env = {
    addEventListener: (type: string, l: (e: { key: string | null }) => void) => win.addEventListener(type, l as unknown as EventListener),
    removeEventListener: (type: string, l: (e: { key: string | null }) => void) => win.removeEventListener(type, l as unknown as EventListener),
    Notification,
    PushManager: o.push === false ? undefined : function PushManager() {},
    navigator: {
      serviceWorker,
      userAgent: "Mozilla/5.0 Test",
      permissions:
        o.permissions === false
          ? undefined
          : { query: vi.fn(async (_d: { name: "notifications" }) => status as unknown as PermissionStatus) },
    },
  };
  /** Another tab wrote `key` (null: cleared the storage). */
  const storageEvent = (key: string | null) => win.dispatchEvent(Object.assign(new Event("storage"), { key }));
  return { env: env as PushEnv, Notification, status, serviceWorker, log, storageEvent };
}

/** The lazy `push` chunk, recording its calls into `log`. */
function fakePush(log: string[], o: { key?: PushResult<string>; register?: PushResult<void>; subscribe?: () => Promise<SubscriptionKeys> } = {}) {
  const reg = {} as ServiceWorkerRegistration;
  const m = {
    getKey: vi.fn(async () => {
      log.push("getKey");
      return o.key ?? ok("server-key");
    }),
    register: vi.fn(async (_s: SubscriptionKeys, _ua: string) => {
      log.push("register");
      return o.register ?? ok(undefined);
    }),
    revoke: vi.fn(async (_endpoint: string) => {
      log.push("revoke");
      return ok(undefined);
    }),
    registerWorker: vi.fn(async (_c?: ServiceWorkerContainer) => {
      log.push("registerWorker");
      return reg;
    }),
    unregisterWorker: vi.fn(async (_c?: ServiceWorkerContainer) => {
      log.push("unregisterWorker");
    }),
    subscribe: vi.fn(async (_r: ServiceWorkerRegistration, _key: string) => {
      log.push("subscribe");
      return o.subscribe ? o.subscribe() : KEYS;
    }),
    unsubscribe: vi.fn(async (_r?: ServiceWorkerRegistration) => {
      log.push("unsubscribe");
      return KEYS.endpoint;
    }),
    onOpenTask: vi.fn((_c: ServiceWorkerContainer, _cb: (t: { id: string; occurrence?: string }) => void) => {
      log.push("onOpenTask");
      return () => log.push("offOpenTask");
    }),
  };
  return m;
}

function setup(
  o: {
    permission?: NotificationPermission;
    answer?: NotificationPermission;
    push?: boolean;
    permissions?: boolean;
    marker?: string;
    user?: string;
    stored?: string | undefined;
    device?: string;
    pushModule?: Parameters<typeof fakePush>[1];
  } = {},
) {
  const b = fakeEnv(o);
  const storage = new MemoryStorage();
  if (o.marker !== undefined) storage.setItem("tp.push", o.marker);
  const push = fakePush(b.log, o.pushModule);
  const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
    throw new Error("the controller must not reach the network itself");
  });
  const state = { user: o.user ?? "u1", stored: "stored" in o ? o.stored : "Europe/Berlin" };
  const writeZone = vi.fn((zone: string) => {
    b.log.push(`writeZone:${zone}`);
  });
  const load = vi.fn(async () => {
    b.log.push("load");
    return push as unknown as typeof import("../push");
  });
  const options: NotificationsOptions = {
    userId: () => state.user,
    storedZone: () => state.stored,
    writeZone,
    load,
    storage,
    env: b.env,
    zone: () => o.device ?? "Europe/Berlin",
  };
  const n = createNotifications(options);
  return { n, ...b, storage, push, fetch, state, writeZone, load };
}

const tick = () => new Promise<void>((r) => setTimeout(r, 0));

afterEach(() => {
  vi.restoreAllMocks();
});
const MARKER_U1 = JSON.stringify({ userId: "u1" });

describe("notifications: state", () => {
  it("no PushManager → unsupported", () => {
    expect(setup({ push: false }).n.state).toBe("unsupported");
  });

  it("no Notification or no service worker → unsupported", () => {
    const a = fakeEnv();
    const noNotification = createNotifications({ userId: () => "u1", storedZone: () => "", writeZone() {}, storage: null, env: { ...a.env, Notification: undefined } });
    expect(noNotification.state).toBe("unsupported");
    const noWorker = createNotifications({
      userId: () => "u1",
      storedZone: () => "",
      writeZone() {},
      storage: null,
      env: { ...a.env, navigator: { userAgent: "x" } },
    });
    expect(noWorker.state).toBe("unsupported");
    expect(noWorker.canPrompt).toBe(false);
  });

  it("permission denied → denied", () => {
    expect(setup({ permission: "denied" }).n.state).toBe("denied");
  });

  it("granted with the marker of the signed-in user → on; another user → off", () => {
    expect(setup({ permission: "granted", marker: MARKER_U1, user: "u1" }).n.state).toBe("on");
    const other = setup({ permission: "granted", marker: MARKER_U1, user: "u2" });
    expect(other.n.state).toBe("off");
    expect(other.n.canPrompt).toBe(false);
  });

  it("granted without a marker (or an unreadable one) → off", () => {
    expect(setup({ permission: "granted" }).n.state).toBe("off");
    expect(setup({ permission: "granted", marker: "{not json" }).n.state).toBe("off");
    expect(setup({ permission: "granted", marker: JSON.stringify({ userId: 7 }) }).n.state).toBe("off");
  });

  it("permission default → off and canPrompt", () => {
    const { n } = setup({ permission: "default", marker: MARKER_U1 });
    expect(n.state).toBe("off");
    expect(n.canPrompt).toBe(true);
  });

  it("follows the signed-in user as it changes", () => {
    const { n, state } = setup({ permission: "granted", marker: MARKER_U1 });
    expect(n.state).toBe("on");
    state.user = "u2";
    expect(n.state).toBe("off");
  });

  it("works without storage", () => {
    const a = fakeEnv({ permission: "granted" });
    const n = createNotifications({ userId: () => "u1", storedZone: () => "", writeZone() {}, storage: null, env: a.env });
    expect(n.state).toBe("off");
  });
});

describe("notifications: enable", () => {
  it("asks the permission synchronously, inside the caller's gesture", () => {
    const { n, log, Notification } = setup();
    void n.enable();
    expect(Notification.requestPermission).toHaveBeenCalledOnce();
    expect(log).toEqual(["requestPermission"]);
  });

  it("granted → registers the worker, subscribes, PUTs, writes the marker, then the zone", async () => {
    const { n, log, push, storage, writeZone, serviceWorker } = setup({ stored: "" });
    expect(await n.enable()).toEqual({ ok: true });
    expect(log).toEqual(["requestPermission", "load", "getKey", "registerWorker", "subscribe", "register", "writeZone:Europe/Berlin"]);
    expect(push.registerWorker).toHaveBeenCalledWith(serviceWorker);
    expect(push.subscribe.mock.calls[0]![1]).toBe("server-key");
    expect(push.register).toHaveBeenCalledWith(KEYS, "Mozilla/5.0 Test");
    expect(storage.getItem("tp.push")).toBe('{"userId":"u1"}');
    expect(writeZone).toHaveBeenCalledOnce();
    expect(n.state).toBe("on");
  });

  it("does not write the zone when it is already the device's", async () => {
    const { n, writeZone } = setup({ stored: "Europe/Berlin" });
    expect(await n.enable()).toEqual({ ok: true });
    expect(writeZone).not.toHaveBeenCalled();
  });

  it("does not write the zone while the settings row is absent", async () => {
    const { n, writeZone } = setup({ stored: undefined });
    expect(await n.enable()).toEqual({ ok: true });
    expect(writeZone).not.toHaveBeenCalled();
  });

  it("the prompt dismissed → cancelled, nothing loaded", async () => {
    const { n, load } = setup({ answer: "default" });
    expect(await n.enable()).toEqual({ ok: false, error: "cancelled" });
    expect(load).not.toHaveBeenCalled();
    expect(n.state).toBe("off");
    expect(n.canPrompt).toBe(true);
  });

  it("the prompt denied → permission_denied and state denied", async () => {
    const { n, load } = setup({ answer: "denied" });
    expect(await n.enable()).toEqual({ ok: false, error: "permission_denied" });
    expect(load).not.toHaveBeenCalled();
    expect(n.state).toBe("denied");
  });

  it("push_disabled → state unavailable, kept for the page's life, no second prompt", async () => {
    const { n, storage, Notification, push } = setup({ pushModule: { key: fail("push_disabled") } });
    expect(await n.enable()).toEqual({ ok: false, error: "push_disabled" });
    expect(n.state).toBe("unavailable");
    expect(storage.getItem("tp.push")).toBeNull();
    expect(push.registerWorker).not.toHaveBeenCalled();
    expect(await n.enable()).toEqual({ ok: false, error: "push_disabled" });
    expect(Notification.requestPermission).toHaveBeenCalledOnce();
  });

  it("a refused registration → its error, no marker", async () => {
    const { n, storage } = setup({ pushModule: { register: fail("bad_subscription") } });
    expect(await n.enable()).toEqual({ ok: false, error: "bad_subscription" });
    expect(storage.getItem("tp.push")).toBeNull();
    expect(n.state).toBe("off");
  });

  it("a subscribe the browser refuses → push_unsupported; NotAllowedError → permission_denied", async () => {
    const a = setup({ pushModule: { subscribe: () => Promise.reject(new DOMException("no push service", "AbortError")) } });
    expect(await a.n.enable()).toEqual({ ok: false, error: "push_unsupported" });
    const b = setup({ pushModule: { subscribe: () => Promise.reject(new DOMException("blocked", "NotAllowedError")) } });
    expect(await b.n.enable()).toEqual({ ok: false, error: "permission_denied" });
  });

  it("the push chunk failing to load → network", async () => {
    const { n, load } = setup();
    load.mockRejectedValueOnce(new TypeError("Failed to fetch dynamically imported module"));
    expect(await n.enable()).toEqual({ ok: false, error: "network" });
    expect(n.state).toBe("off");
  });

  it("unsupported → push_unsupported without a prompt", async () => {
    const { n, Notification } = setup({ push: false });
    expect(await n.enable()).toEqual({ ok: false, error: "push_unsupported" });
    expect(Notification.requestPermission).not.toHaveBeenCalled();
  });
});

describe("notifications: disable, refresh, forget", () => {
  it("disable → unsubscribe, DELETE, unregister, marker removed, off", async () => {
    const { n, log, push, storage, serviceWorker } = setup({ permission: "granted", marker: MARKER_U1 });
    expect(await n.disable()).toEqual({ ok: true });
    expect(log).toEqual(["load", "unsubscribe", "revoke", "unregisterWorker"]);
    expect(push.unsubscribe).toHaveBeenCalledWith(undefined, serviceWorker);
    expect(push.revoke).toHaveBeenCalledWith(KEYS.endpoint);
    expect(push.unregisterWorker).toHaveBeenCalledWith(serviceWorker);
    expect(storage.getItem("tp.push")).toBeNull();
    expect(n.state).toBe("off");
  });

  it("disable without a subscription skips the DELETE", async () => {
    const { n, log, push } = setup({ permission: "granted", marker: MARKER_U1 });
    push.unsubscribe.mockImplementationOnce(async () => {
      log.push("unsubscribe");
      return undefined as unknown as string;
    });
    expect(await n.disable()).toEqual({ ok: true });
    expect(log).toEqual(["load", "unsubscribe", "unregisterWorker"]);
  });

  it("disable with the chunk unreachable changes nothing", async () => {
    const { n, load, storage } = setup({ permission: "granted", marker: MARKER_U1 });
    load.mockRejectedValueOnce(new TypeError("offline"));
    expect(await n.disable()).toEqual({ ok: false, error: "network" });
    expect(storage.getItem("tp.push")).toBe(MARKER_U1);
    expect(n.state).toBe("on");
  });

  it("refresh when on → re-registers the worker and the subscription, then the zone", async () => {
    const { n, log } = setup({ permission: "granted", marker: MARKER_U1, stored: "Asia/Tokyo" });
    await n.refresh();
    expect(log).toEqual(["load", "getKey", "registerWorker", "subscribe", "register", "writeZone:Europe/Berlin"]);
    expect(n.state).toBe("on");
  });

  it("refresh when off does nothing", async () => {
    const { n, load, log } = setup({ permission: "granted" });
    await n.refresh();
    expect(load).not.toHaveBeenCalled();
    expect(log).toEqual([]);
  });

  it("refresh answered push_disabled → unavailable", async () => {
    const { n } = setup({ permission: "granted", marker: MARKER_U1, pushModule: { key: fail("push_disabled") } });
    await n.refresh();
    expect(n.state).toBe("unavailable");
  });

  it("syncZone never reaches the network: 50 calls, 0 requests, one write while the stored zone differs", async () => {
    const { n, fetch, load, writeZone } = setup({ permission: "granted", marker: MARKER_U1, stored: "" });
    for (let i = 0; i < 50; i++) n.syncZone();
    await tick();
    expect(fetch).not.toHaveBeenCalled();
    expect(load).not.toHaveBeenCalled();
    expect(writeZone).toHaveBeenCalledTimes(1);
    expect(writeZone).toHaveBeenCalledWith("Europe/Berlin");
  });

  it("syncZone writes again when the stored zone changes to another one (another device)", async () => {
    const { n, state, writeZone } = setup({ permission: "granted", marker: MARKER_U1, stored: "Asia/Tokyo" });
    n.syncZone();
    await tick(); // the first call waits for the effects module (the push chunk); later ones are synchronous
    state.stored = "Europe/Berlin";
    n.syncZone();
    state.stored = "America/New_York";
    n.syncZone();
    expect(writeZone.mock.calls).toEqual([["Europe/Berlin"], ["Europe/Berlin"]]);
  });

  it("syncZone writes the device's zone back after another browser flipped it (A5, I1)", async () => {
    // As in the app: `writeZone` runs `settings.timeZone`, whose mutation reaches the store at once,
    // and nothing calls syncZone between this browser's write and the other browser's flip.
    const { n, state, writeZone } = setup({ permission: "granted", marker: MARKER_U1, stored: "Asia/Tokyo" });
    writeZone.mockImplementation((zone: string) => {
      state.stored = zone;
    });
    n.syncZone(); // visible: Tokyo → Berlin, landed
    await tick();
    state.stored = "Asia/Tokyo"; // the browser in Tokyo wrote its zone
    n.syncZone(); // visible again
    expect(writeZone.mock.calls).toEqual([["Europe/Berlin"], ["Europe/Berlin"]]);
  });

  it("syncZone does nothing when off", () => {
    const { n, writeZone } = setup({ permission: "granted", stored: "" });
    n.syncZone();
    expect(writeZone).not.toHaveBeenCalled();
  });

  it("forget → unsubscribe, unregister, marker removed, no server call", async () => {
    const { n, log, push, fetch, storage, serviceWorker } = setup({ permission: "granted", marker: MARKER_U1 });
    await n.forget();
    expect(log).toEqual(["load", "unsubscribe", "unregisterWorker"]);
    expect(push.unsubscribe).toHaveBeenCalledWith(undefined, serviceWorker);
    expect(push.revoke).not.toHaveBeenCalled();
    expect(push.getKey).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    expect(storage.getItem("tp.push")).toBeNull();
    expect(n.state).toBe("off");
  });

  it("forget drops the marker even when the chunk cannot load", async () => {
    const { n, load, storage } = setup({ permission: "granted", marker: MARKER_U1 });
    load.mockRejectedValueOnce(new TypeError("offline"));
    await n.forget();
    expect(storage.getItem("tp.push")).toBeNull();
  });
});

describe("notifications: the permission changed outside the app (Review Focus 2)", () => {
  it("marker present but the permission now denied → denied, refresh sends nothing", async () => {
    const { n, Notification, load } = setup({ permission: "granted", marker: MARKER_U1 });
    expect(n.state).toBe("on");
    Notification.permission = "denied";
    await n.refresh();
    expect(n.state).toBe("denied");
    expect(load).not.toHaveBeenCalled();
  });

  it("reset to default → off with canPrompt, and enable prompts again", async () => {
    const { n, Notification, storage } = setup({ permission: "granted", marker: MARKER_U1 });
    Notification.permission = "default";
    n.syncZone();
    expect(n.state).toBe("off");
    expect(n.canPrompt).toBe(true);
    expect(await n.enable()).toEqual({ ok: true });
    expect(Notification.requestPermission).toHaveBeenCalledOnce();
    expect(storage.getItem("tp.push")).toBe(MARKER_U1);
    expect(n.state).toBe("on");
  });

  it("a permissions change event updates the state", async () => {
    const { n, Notification, status } = setup({ permission: "granted", marker: MARKER_U1 });
    await tick(); // the permissions query resolves
    expect(n.state).toBe("on");
    Notification.permission = "denied";
    status.dispatchEvent(new Event("change"));
    expect(n.state).toBe("denied");
    Notification.permission = "default";
    status.dispatchEvent(new Event("change"));
    expect(n.state).toBe("off");
    expect(n.canPrompt).toBe(true);
  });

  it("no permissions API: the state still follows on the next re-read", () => {
    const { n, Notification } = setup({ permission: "granted", marker: MARKER_U1, permissions: false });
    Notification.permission = "denied";
    n.syncZone();
    expect(n.state).toBe("denied");
  });
});

describe("notifications: blocked storage (M1)", () => {
  /** Storage whose reads work but whose writes throw (a quota, a blocked write). */
  class ReadOnlyStorage extends MemoryStorage {
    override setItem(): void {
      throw new DOMException("blocked", "QuotaExceededError");
    }
    override removeItem(): void {
      throw new DOMException("blocked", "SecurityError");
    }
  }
  /** Storage whose every method throws. */
  class ThrowingStorage extends MemoryStorage {
    override getItem(): string | null {
      throw new DOMException("blocked", "SecurityError");
    }
    override setItem(): void {
      throw new DOMException("blocked", "SecurityError");
    }
    override removeItem(): void {
      throw new DOMException("blocked", "SecurityError");
    }
  }

  function withStorage(storage: Storage) {
    const b = fakeEnv();
    const push = fakePush(b.log);
    const n = createNotifications({
      userId: () => "u1",
      storedZone: () => "Europe/Berlin",
      writeZone() {},
      load: async () => push as unknown as typeof import("../push"),
      storage,
      env: b.env,
      zone: () => "Europe/Berlin",
    });
    return { n, ...b };
  }

  it.each([
    ["writes throw, reads work", () => new ReadOnlyStorage()],
    ["every call throws", () => new ThrowingStorage()],
  ])("%s: on for this page, kept across re-reads", async (_name, make) => {
    const { n } = withStorage(make());
    expect(n.state).toBe("off");
    expect(await n.enable()).toEqual({ ok: true });
    expect(n.state).toBe("on");
    n.syncZone();
    await n.refresh();
    expect(n.state).toBe("on");
    expect(await n.disable()).toEqual({ ok: true });
    n.syncZone();
    expect(n.state).toBe("off");
  });

  it("a localStorage getter that throws: no crash, on for this page", async () => {
    const before = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      get() {
        throw new DOMException("blocked", "SecurityError");
      },
    });
    try {
      const b = fakeEnv();
      const push = fakePush(b.log);
      const n = createNotifications({
        userId: () => "u1",
        storedZone: () => "Europe/Berlin",
        writeZone() {},
        load: async () => push as unknown as typeof import("../push"),
        env: b.env,
      });
      expect(n.state).toBe("off");
      expect(await n.enable()).toEqual({ ok: true });
      n.syncZone();
      expect(n.state).toBe("on");
    } finally {
      if (before) Object.defineProperty(globalThis, "localStorage", before);
      else delete (globalThis as { localStorage?: unknown }).localStorage;
    }
  });
});

describe("notifications: the worker's registration fails", () => {
  it("a worker that cannot install or activate → network, no marker (C1's bounded wait)", async () => {
    const { n, push, storage } = setup();
    push.registerWorker.mockRejectedValueOnce(new Error("service worker: not activated in time"));
    expect(await n.enable()).toEqual({ ok: false, error: "network" });
    expect(push.subscribe).not.toHaveBeenCalled();
    expect(storage.getItem("tp.push")).toBeNull();
  });
});

describe("notifications: listen", () => {
  it("attaches the open-task listener once the push chunk is loaded", async () => {
    const { n, push, serviceWorker } = setup({ permission: "granted", marker: MARKER_U1 });
    const onOpen = vi.fn();
    n.listen(onOpen);
    expect(push.onOpenTask).not.toHaveBeenCalled();
    await n.refresh();
    expect(push.onOpenTask).toHaveBeenCalledOnce();
    expect(push.onOpenTask.mock.calls[0]![0]).toBe(serviceWorker);
    push.onOpenTask.mock.calls[0]![1]({ id: "t1", occurrence: "2026-11-23" });
    expect(onOpen).toHaveBeenCalledWith({ id: "t1", occurrence: "2026-11-23" });
    await n.refresh();
    expect(push.onOpenTask).toHaveBeenCalledOnce();
  });

  it("loads the push chunk itself when on, so an early click finds the listener (Task 5 review M2)", async () => {
    const { n, push, load } = setup({ permission: "granted", marker: MARKER_U1 });
    n.listen(() => {});
    await tick();
    expect(load).toHaveBeenCalledOnce();
    expect(push.onOpenTask).toHaveBeenCalledOnce();
    expect(push.getKey).not.toHaveBeenCalled(); // no re-registration: that is `refresh`'s, at idle
  });

  it("loads nothing when off; attaches once a later enable loads the chunk", async () => {
    const { n, push, load } = setup();
    n.listen(() => {});
    await tick();
    expect(load).not.toHaveBeenCalled();
    expect(await n.enable()).toEqual({ ok: true });
    expect(push.onOpenTask).toHaveBeenCalledOnce();
  });

  it("attaches when another tab turned notifications on since, at the next syncZone (whole-branch review M1)", async () => {
    const { n, push, load, Notification, storage } = setup();
    const onOpen = vi.fn();
    n.listen(onOpen);
    await tick();
    expect(load).not.toHaveBeenCalled();
    // Another tab enables: the permission and the shared marker change; this tab becomes visible.
    Notification.permission = "granted";
    storage.setItem("tp.push", MARKER_U1);
    n.syncZone();
    await tick();
    expect(push.onOpenTask).toHaveBeenCalledOnce();
    push.onOpenTask.mock.calls[0]![1]({ id: "t1" });
    expect(onOpen).toHaveBeenCalledWith({ id: "t1" });
    n.syncZone();
    expect(push.onOpenTask).toHaveBeenCalledOnce();
  });

  it("attaches when another tab turns notifications on while this one stays visible: the marker's storage event (whole-branch review)", async () => {
    const { n, push, load, Notification, storage, storageEvent } = setup();
    const onOpen = vi.fn();
    n.listen(onOpen);
    await tick();
    expect(load).not.toHaveBeenCalled();
    Notification.permission = "granted";
    storageEvent("tp.other"); // another key: nothing
    await tick();
    expect(load).not.toHaveBeenCalled();
    storage.setItem("tp.push", MARKER_U1); // the other tab's enable, its last step
    storageEvent("tp.push");
    await tick();
    expect(n.state).toBe("on");
    expect(push.onOpenTask).toHaveBeenCalledOnce();
    push.onOpenTask.mock.calls[0]![1]({ id: "t1" });
    expect(onOpen).toHaveBeenCalledWith({ id: "t1" });
    storageEvent(null);
    await tick();
    expect(push.onOpenTask).toHaveBeenCalledOnce();
  });

  it("the marker turned off in another tab: the state follows at once", async () => {
    const { n, storage, storageEvent } = setup({ permission: "granted", marker: MARKER_U1 });
    expect(n.state).toBe("on");
    storage.removeItem("tp.push");
    storageEvent("tp.push");
    expect(n.state).toBe("off");
  });

  it("without a listen callback, syncZone and the marker watch load nothing beyond the zone check", async () => {
    const { n, push, load, storageEvent } = setup({ permission: "granted", marker: MARKER_U1 });
    n.syncZone();
    storageEvent("tp.push");
    await tick();
    expect(load).not.toHaveBeenCalled();
    expect(push.onOpenTask).not.toHaveBeenCalled();
  });

  it("after dispose, syncZone and the marker watch attach nothing", async () => {
    const { n, push, Notification, storage, storageEvent } = setup();
    n.listen(() => {});
    n.dispose();
    Notification.permission = "granted";
    storage.setItem("tp.push", MARKER_U1);
    storageEvent("tp.push");
    n.syncZone();
    await tick();
    expect(push.onOpenTask).not.toHaveBeenCalled();
  });

  it("attaches at once when the chunk is already loaded", async () => {
    const { n, push } = setup({ permission: "granted", marker: MARKER_U1 });
    await n.refresh();
    n.listen(() => {});
    expect(push.onOpenTask).toHaveBeenCalledOnce();
  });
});

describe("notifications: dispose (Task 10 review I1)", () => {
  it("detaches the click listener and the permission watch; a second controller has the only listener", async () => {
    const a = setup({ permission: "granted", marker: MARKER_U1 });
    const first = vi.fn();
    a.n.listen(first);
    await tick();
    expect(a.push.onOpenTask).toHaveBeenCalledOnce();
    a.n.dispose();
    expect(a.log).toContain("offOpenTask");
    // The permission watch is gone: a change no longer reaches the disposed controller.
    a.Notification.permission = "denied";
    a.status.dispatchEvent(new Event("change"));
    expect(a.n.state).toBe("on");
    // Sign-out → sign-in on one page: the next Shell's controller attaches its own listener.
    const b = setup({ permission: "granted", marker: MARKER_U1 });
    const second = vi.fn();
    b.n.listen(second);
    await tick();
    expect(b.push.onOpenTask).toHaveBeenCalledOnce();
    b.push.onOpenTask.mock.calls[0]![1]({ id: "t1" });
    expect(second).toHaveBeenCalledWith({ id: "t1" });
    expect(first).not.toHaveBeenCalled();
  });

  it("a chunk that lands after dispose attaches nothing", async () => {
    const { n, push } = setup({ permission: "granted", marker: MARKER_U1 });
    n.listen(() => {});
    n.dispose(); // before the effects module and the push client have loaded
    await tick();
    await n.refresh();
    expect(push.onOpenTask).not.toHaveBeenCalled();
  });
});
