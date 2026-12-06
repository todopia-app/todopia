import { describe, expect, it, vi } from "vitest";
import { onOpenTask, registerWorker, subscribe, unregisterWorker, unsubscribe } from "./index";

/** base64url without padding, as the server and the push services write keys. */
const b64url = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64url");

const SERVER_KEY = new Uint8Array(65).map((_, i) => (i * 7 + 4) & 0xff);
const OTHER_KEY = new Uint8Array(65).map((_, i) => (i * 3 + 1) & 0xff);
const P256DH = new Uint8Array(65).map((_, i) => (255 - i) & 0xff);
const AUTH = new Uint8Array(16).map((_, i) => (i * 17) & 0xff);

function fakeSubscription(endpoint: string, key: Uint8Array | null) {
  return {
    endpoint,
    options: { applicationServerKey: key ? key.slice().buffer : null, userVisibleOnly: true },
    getKey: (name: "p256dh" | "auth") => (name === "p256dh" ? P256DH.slice().buffer : AUTH.slice().buffer),
    unsubscribe: vi.fn(async () => true),
  };
}
type FakeSubscription = ReturnType<typeof fakeSubscription>;

function fakeRegistration(existing: FakeSubscription | null) {
  let current = existing;
  const pushManager = {
    getSubscription: vi.fn(async () => current),
    subscribe: vi.fn(async (o: PushSubscriptionOptionsInit) => {
      current = fakeSubscription("https://fcm.googleapis.com/fcm/send/new", new Uint8Array(o.applicationServerKey as ArrayBuffer));
      return current;
    }),
  };
  return { pushManager, reg: { pushManager } as unknown as ServiceWorkerRegistration };
}

describe("subscribe", () => {
  it("keeps a subscription made with the server's key", async () => {
    const sub = fakeSubscription("https://fcm.googleapis.com/fcm/send/old", SERVER_KEY);
    const { pushManager, reg } = fakeRegistration(sub);
    expect(await subscribe(reg, b64url(SERVER_KEY))).toEqual({
      endpoint: "https://fcm.googleapis.com/fcm/send/old",
      p256dh: b64url(P256DH),
      auth: b64url(AUTH),
    });
    expect(sub.unsubscribe).not.toHaveBeenCalled();
    expect(pushManager.subscribe).not.toHaveBeenCalled();
  });

  it("re-subscribes when the existing subscription has another key (A19)", async () => {
    const sub = fakeSubscription("https://fcm.googleapis.com/fcm/send/old", OTHER_KEY);
    const { pushManager, reg } = fakeRegistration(sub);
    const keys = await subscribe(reg, b64url(SERVER_KEY));
    expect(sub.unsubscribe).toHaveBeenCalledOnce();
    expect(pushManager.subscribe).toHaveBeenCalledOnce();
    const o = pushManager.subscribe.mock.calls[0]![0];
    expect(o.userVisibleOnly).toBe(true);
    expect(new Uint8Array(o.applicationServerKey as ArrayBuffer)).toEqual(SERVER_KEY);
    expect(keys.endpoint).toBe("https://fcm.googleapis.com/fcm/send/new");
    // Unsubscribed before subscribing again: a push service refuses a second key on one registration.
    expect(sub.unsubscribe.mock.invocationCallOrder[0]!).toBeLessThan(pushManager.subscribe.mock.invocationCallOrder[0]!);
  });

  it("re-subscribes a subscription without a key", async () => {
    const sub = fakeSubscription("https://fcm.googleapis.com/fcm/send/old", null);
    const { pushManager, reg } = fakeRegistration(sub);
    await subscribe(reg, b64url(SERVER_KEY));
    expect(sub.unsubscribe).toHaveBeenCalledOnce();
    expect(pushManager.subscribe).toHaveBeenCalledOnce();
  });

  it("subscribes when there is none, and accepts a padded or standard base64 key", async () => {
    const { pushManager, reg } = fakeRegistration(null);
    const padded = Buffer.from(SERVER_KEY).toString("base64");
    const keys = await subscribe(reg, padded);
    expect(new Uint8Array(pushManager.subscribe.mock.calls[0]![0].applicationServerKey as ArrayBuffer)).toEqual(SERVER_KEY);
    expect(keys).toEqual({ endpoint: "https://fcm.googleapis.com/fcm/send/new", p256dh: b64url(P256DH), auth: b64url(AUTH) });
  });
});

describe("unsubscribe", () => {
  it("unsubscribes and returns the endpoint it had", async () => {
    const sub = fakeSubscription("https://fcm.googleapis.com/fcm/send/old", SERVER_KEY);
    const { reg } = fakeRegistration(sub);
    expect(await unsubscribe(reg)).toBe("https://fcm.googleapis.com/fcm/send/old");
    expect(sub.unsubscribe).toHaveBeenCalledOnce();
  });

  it("is undefined without a subscription or a registration", async () => {
    expect(await unsubscribe(fakeRegistration(null).reg)).toBeUndefined();
    expect(await unsubscribe(undefined)).toBeUndefined();
  });

  it("without a registration, finds the /app/ one through the container it is given", async () => {
    const sub = fakeSubscription("https://fcm.googleapis.com/fcm/send/old", SERVER_KEY);
    const { reg } = fakeRegistration(sub);
    const c = { getRegistration: vi.fn(async () => reg) } as unknown as ServiceWorkerContainer;
    expect(await unsubscribe(undefined, c)).toBe("https://fcm.googleapis.com/fcm/send/old");
    expect(c.getRegistration).toHaveBeenCalledWith("/app/");
    expect(sub.unsubscribe).toHaveBeenCalledOnce();
  });
});

describe("the worker's registration", () => {
  it("registers /app/sw.js with the /app/ scope", async () => {
    const reg = { active: {} } as ServiceWorkerRegistration;
    const c = { register: vi.fn(async () => reg) } as unknown as ServiceWorkerContainer;
    expect(await registerWorker(c)).toBe(reg);
    expect(c.register).toHaveBeenCalledWith("/app/sw.js", { scope: "/app/" });
  });

  /** A first registration: `register()` resolves while the worker is still installing (`active` null). */
  function installing(state: ServiceWorkerState = "installing") {
    const worker = Object.assign(new EventTarget(), { state });
    const { pushManager } = fakeRegistration(null);
    const reg = { active: null as unknown, installing: worker, waiting: null, pushManager };
    const c = { register: vi.fn(async () => reg as unknown as ServiceWorkerRegistration) } as unknown as ServiceWorkerContainer;
    const step = (next: ServiceWorkerState) => {
      worker.state = next;
      if (next === "activating" || next === "activated") reg.active = worker;
      worker.dispatchEvent(new Event("statechange"));
    };
    return { reg, c, pushManager, step };
  }
  const flush = async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve();
  };

  it("resolves only once the worker is activated, so subscribe never meets an inactive one (C1)", async () => {
    const { c, pushManager, step } = installing();
    let done = false;
    const run = registerWorker(c)
      .then((r) => subscribe(r, b64url(SERVER_KEY)))
      .then(() => (done = true));
    await flush();
    expect(pushManager.subscribe).not.toHaveBeenCalled();
    step("installed");
    step("activating");
    await flush();
    expect(pushManager.subscribe).not.toHaveBeenCalled();
    step("activated");
    await run;
    expect(done).toBe(true);
    expect(pushManager.subscribe).toHaveBeenCalledOnce();
  });

  it("a waiting worker is waited for too", async () => {
    const worker = Object.assign(new EventTarget(), { state: "installed" as ServiceWorkerState });
    const reg = { active: null as unknown, installing: null, waiting: worker };
    const c = { register: vi.fn(async () => reg as unknown as ServiceWorkerRegistration) } as unknown as ServiceWorkerContainer;
    const run = registerWorker(c);
    await flush();
    worker.state = "activated";
    reg.active = worker;
    worker.dispatchEvent(new Event("statechange"));
    await expect(run).resolves.toBe(reg);
  });

  it("an install that fails (redundant) rejects", async () => {
    const { c, step } = installing();
    const run = registerWorker(c);
    await flush();
    step("redundant");
    await expect(run).rejects.toThrow(/redundant|install/);
  });

  it("an install already redundant when checked rejects at once, without the bounded wait", async () => {
    vi.useFakeTimers();
    try {
      const { c } = installing("redundant");
      const caught = registerWorker(c, 10_000).catch((e: unknown) => e);
      await vi.advanceTimersByTimeAsync(0); // no time passes
      expect(await Promise.race([caught, Promise.resolve("pending")])).toBeInstanceOf(Error);
    } finally {
      vi.useRealTimers();
    }
  });

  it("an install that never activates rejects after the bounded wait, not a hang", async () => {
    vi.useFakeTimers();
    try {
      const { c } = installing();
      const run = registerWorker(c, 10_000);
      const caught = run.catch((e: unknown) => e);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(await caught).toBeInstanceOf(Error);
    } finally {
      vi.useRealTimers();
    }
  });

  it("unregisters the /app/ registration, if any", async () => {
    const unregister = vi.fn(async () => true);
    const c = { getRegistration: vi.fn(async () => ({ unregister })) } as unknown as ServiceWorkerContainer;
    await unregisterWorker(c);
    expect(c.getRegistration).toHaveBeenCalledWith("/app/");
    expect(unregister).toHaveBeenCalledOnce();
    const none = { getRegistration: vi.fn(async () => undefined) } as unknown as ServiceWorkerContainer;
    await expect(unregisterWorker(none)).resolves.toBeUndefined();
  });
});

describe("onOpenTask", () => {
  const message = (data: unknown) => new MessageEvent("message", { data });

  it("calls back only for tp.openTask messages, and its disposer detaches", () => {
    const target = new EventTarget();
    const c = target as unknown as ServiceWorkerContainer;
    const cb = vi.fn();
    const dispose = onOpenTask(c, cb);
    target.dispatchEvent(message({ type: "tp.openTask", id: "t1", occurrence: "2026-11-23" }));
    target.dispatchEvent(message({ type: "tp.openTask", id: "t2" }));
    target.dispatchEvent(message({ type: "tp.openTask", id: "t3", occurrence: 7 }));
    target.dispatchEvent(message({ type: "other", id: "t4" }));
    target.dispatchEvent(message({ type: "tp.openTask" }));
    target.dispatchEvent(message({ type: "tp.openTask", id: "" }));
    target.dispatchEvent(message("tp.openTask"));
    target.dispatchEvent(message(null));
    expect(cb.mock.calls).toEqual([[{ id: "t1", occurrence: "2026-11-23" }], [{ id: "t2" }], [{ id: "t3" }]]);
    dispose();
    target.dispatchEvent(message({ type: "tp.openTask", id: "t5" }));
    expect(cb).toHaveBeenCalledTimes(3);
  });
});
