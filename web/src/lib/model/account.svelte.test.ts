import { flushSync } from "svelte";
import { describe, expect, it, vi } from "vitest";
import { openBlobs } from "../blob";
import type { AuthClient, AuthError, Me, Result } from "../auth";
import type { SyncEngine, SyncEngineOptions } from "../sync";
import { createAccount, createAccountEngine, type AccountOptions, type CachedAccount } from "./account.svelte";

const GB = 1073741824;
const ME_A: Me = { user: { id: "user-a", email: "a@example.com", hasPassword: true, providers: [] }, workspaceId: "ws-a", attachments: true, storageQuota: GB, calendars: ["google", "link"] };
const ME_B: Me = { user: { id: "user-b", email: "b@example.com", hasPassword: true, providers: [] }, workspaceId: "ws-b", attachments: true, storageQuota: GB, calendars: ["google", "link"] };
const CACHED_A: CachedAccount = { userId: "user-a", workspaceId: "ws-a", email: "a@example.com", attachments: true, storageQuota: GB, calendars: ["google", "link"] };

const ok = <T>(value: T): Result<T> => ({ ok: true, value });
const err = <T>(code: AuthError["code"]): Result<T> => ({ ok: false, error: { code } });

/** Lets timers scheduled with a 0 delay run. */
const tick = () => new Promise<void>((r) => setTimeout(r, 0));

/** A deferred value, to hold a fake call open. */
function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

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

function fakeEngine() {
  const e = {
    pending: 0,
    start: vi.fn(async () => {}),
    stop: vi.fn(async () => {}),
  };
  return e as typeof e & SyncEngine;
}

function setup(
  o: {
    me?: (signal?: AbortSignal) => Promise<Result<Me>>;
    wipe?: () => Promise<void>;
    cached?: CachedAccount;
    storage?: MemoryStorage;
    events?: EventTarget;
    /** Defaults to `null` (no lock, the M1b per-tab behaviour); pass `undefined` for the default `navigator.locks`. */
    locks?: AccountOptions["locks"];
    /** Whether the tab is hidden, for the upgrade notice (default: visible). */
    hidden?: () => boolean;
    firstFrame?: AccountOptions["firstFrame"];
  } = {},
) {
  const calls: string[] = [];
  const storage = o.storage ?? new MemoryStorage();
  if (o.cached) storage.setItem("tp.account", JSON.stringify(o.cached));
  const auth = {
    me: vi.fn(o.me ?? (async () => err<Me>("unauthenticated"))),
    signOut: vi.fn(async () => {
      calls.push("api.signOut");
      return ok(undefined);
    }),
    signOutAll: vi.fn(async () => {
      calls.push("api.signOutAll");
      return ok(undefined);
    }),
    confirmDelete: vi.fn(async () => {
      calls.push("api.confirmDelete");
      return ok(undefined);
    }),
  } as unknown as AuthClient;
  const wipe = vi.fn(
    o.wipe ??
      (async () => {
        calls.push("wipe");
      }),
  );
  const engines: { engine: ReturnType<typeof fakeEngine>; acct: CachedAccount; lost: () => void; upgrade: () => void }[] = [];
  const newEngine = vi.fn((acct: CachedAccount, lost: () => void, upgrade: () => void) => {
    const engine = fakeEngine();
    engine.stop.mockImplementation(async () => {
      calls.push("engine.stop");
    });
    engines.push({ engine, acct, lost, upgrade });
    return engine;
  });
  const locks = "locks" in o ? o.locks : null;
  const reload = vi.fn();
  const account = createAccount({ auth, storage, wipe, newEngine, storageEvents: o.events, locks, reload, hidden: o.hidden ?? (() => false), firstFrame: o.firstFrame });
  return { account, auth, storage, wipe, newEngine, engines, calls, reload };
}

const cachedIn = (s: Storage) => JSON.parse(s.getItem("tp.account") ?? "null");

describe("start()", () => {
  it("with a cached account is signedIn synchronously, before any me() answer", async () => {
    const me = deferred<Result<Me>>();
    const t = setup({ cached: CACHED_A, me: () => me.promise });
    expect(t.account.status).toBe("loading");
    const started = t.account.start();
    expect(t.account.status).toBe("signedIn");
    expect(t.account.account).toEqual(CACHED_A);
    expect(t.engines).toHaveLength(1);
    expect(t.engines[0]!.acct).toEqual(CACHED_A);
    expect(t.engines[0]!.engine.start).toHaveBeenCalledTimes(1);
    expect(t.account.engine).toBe(t.engines[0]!.engine);
    expect(t.auth.me).not.toHaveBeenCalled(); // nothing on the network before the first render
    await tick();
    expect(t.auth.me).toHaveBeenCalledTimes(1); // the one background refresh, after the render
    me.resolve(ok(ME_A));
    await started;
    expect(t.auth.me).toHaveBeenCalledTimes(1);
    expect(t.account.status).toBe("signedIn");
    expect(t.engines).toHaveLength(1); // same user: the engine keeps running
    expect(t.wipe).not.toHaveBeenCalled();
  });

  it("refreshes the cached email from the background me()", async () => {
    const t = setup({ cached: CACHED_A, me: async () => ok({ ...ME_A, user: { ...ME_A.user, email: "new@example.com" } }) });
    await t.account.start();
    expect(t.account.account?.email).toBe("new@example.com");
    expect(cachedIn(t.storage).email).toBe("new@example.com");
    expect(t.engines).toHaveLength(1);
  });

  it("with a cached account and a 401 from me() is signed out without a wipe", async () => {
    const t = setup({ cached: CACHED_A, me: async () => err("unauthenticated") });
    await t.account.start();
    expect(t.account.status).toBe("signedOut");
    expect(t.storage.getItem("tp.account")).toBeNull();
    expect(t.engines[0]!.engine.stop).toHaveBeenCalled();
    expect(t.wipe).not.toHaveBeenCalled();
  });

  it("with a cached account and a network failure stays signed in (marked offline)", async () => {
    const t = setup({ cached: CACHED_A, me: async () => err("network") });
    await t.account.start();
    expect(t.account.status).toBe("signedIn");
    expect(t.account.offline).toBe(true);
  });

  it("with a cached account and a server error stays signed in and not offline", async () => {
    const t = setup({ cached: CACHED_A, me: async () => err("unavailable") });
    await t.account.start();
    expect(t.account.status).toBe("signedIn");
    expect(t.account.offline).toBe(false);
  });

  it("with a cached account and a different user from me() wipes, then switches", async () => {
    const t = setup({ cached: CACHED_A, me: async () => ok(ME_B) });
    await t.account.start();
    expect(t.calls).toEqual(["engine.stop", "wipe"]);
    expect(t.account.account).toEqual({ userId: "user-b", workspaceId: "ws-b", email: "b@example.com", attachments: true, storageQuota: GB, calendars: ["google", "link"] });
    expect(t.engines).toHaveLength(2);
    expect(t.engines[1]!.acct.workspaceId).toBe("ws-b");
  });

  it("without a cache: me() 200 caches the account and signs in", async () => {
    const t = setup({ me: async () => ok(ME_A) });
    await t.account.start();
    expect(t.account.status).toBe("signedIn");
    expect(cachedIn(t.storage)).toEqual(CACHED_A);
    expect(t.engines).toHaveLength(1);
    expect(t.wipe).not.toHaveBeenCalled();
  });

  it("without a cache: me() 401 is signedOut, not offline", async () => {
    const t = setup({ me: async () => err("unauthenticated") });
    await t.account.start();
    expect(t.account.status).toBe("signedOut");
    expect(t.account.offline).toBe(false);
    expect(t.engines).toHaveLength(0);
  });

  it("without a cache: a network failure is signedOut + offline", async () => {
    const t = setup({ me: async () => err("network") });
    await t.account.start();
    expect(t.account.status).toBe("signedOut");
    expect(t.account.offline).toBe(true);
  });

  it("ignores a corrupt cache", async () => {
    const t = setup({ me: async () => err("unauthenticated") });
    t.storage.setItem("tp.account", '{"userId":1}');
    await t.account.start();
    expect(t.account.status).toBe("signedOut");
    expect(t.engines).toHaveLength(0);
  });

  it("the refresh waits for the app's first frame, which gets the started engine", async () => {
    const frame = deferred<void>();
    const firstFrame = vi.fn<NonNullable<AccountOptions["firstFrame"]>>(() => frame.promise);
    const t = setup({ cached: CACHED_A, firstFrame });
    const started = t.account.start();
    expect(firstFrame).toHaveBeenCalledExactlyOnceWith(t.account.engine);
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(t.auth.me).not.toHaveBeenCalled();
    frame.resolve();
    await started;
    expect(t.auth.me).toHaveBeenCalledOnce();
  });

  it("a sign-out before the deferred refresh runs cancels it", async () => {
    const t = setup({ cached: CACHED_A, me: async () => ok(ME_A) });
    const started = t.account.start();
    await t.account.signOut();
    await started;
    expect(t.auth.me).not.toHaveBeenCalled();
    expect(t.account.status).toBe("signedOut");
    expect(t.engines).toHaveLength(1);
  });

  it("a sign-out during the background me() wins over its late answer", async () => {
    const me = deferred<Result<Me>>();
    const t = setup({ cached: CACHED_A, me: () => me.promise });
    const started = t.account.start();
    await tick();
    expect(t.auth.me).toHaveBeenCalledTimes(1);
    await t.account.signOut();
    me.resolve(ok(ME_A));
    await started;
    expect(t.account.status).toBe("signedOut");
    expect(t.storage.getItem("tp.account")).toBeNull();
    expect(t.engines).toHaveLength(1);
  });
});

describe("start() me() timeout", () => {
  it("without a cache aborts me() after 10 s and is signedOut + offline", async () => {
    vi.useFakeTimers();
    try {
      let seen: AbortSignal | undefined;
      const t = setup({
        me: (signal) => {
          seen = signal;
          return new Promise(() => {}); // a stalled network: never answers
        },
      });
      const started = t.account.start();
      await vi.advanceTimersByTimeAsync(9999);
      expect(t.account.status).toBe("loading");
      expect(seen?.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await started;
      expect(seen?.aborted).toBe(true); // the request is cancelled, not just forgotten
      expect(t.account.status).toBe("signedOut");
      expect(t.account.offline).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("an answer before the cap is used as is", async () => {
    vi.useFakeTimers();
    try {
      const t = setup({ me: () => new Promise((r) => setTimeout(() => r(ok(ME_A)), 9000)) });
      const started = t.account.start();
      await vi.advanceTimersByTimeAsync(9000);
      await started;
      expect(t.account.status).toBe("signedIn");
      expect(t.account.offline).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("other tabs (storage events on tp.account)", () => {
  const storageEvent = (key: string | null) => Object.assign(new Event("storage"), { key });

  async function signedInA() {
    const events = new EventTarget();
    const t = setup({ cached: CACHED_A, me: async () => ok(ME_A), events });
    await t.account.start();
    t.storage.setItem("tp.dataOwner", "user-a");
    expect(t.account.status).toBe("signedIn");
    return { ...t, events };
  }

  it("tp.account removed by another tab: stop and sign out here, no wipe, data owner kept", async () => {
    const t = await signedInA();
    t.storage.removeItem("tp.account");
    t.events.dispatchEvent(storageEvent("tp.account"));
    expect(t.account.status).toBe("signedOut");
    expect(t.account.account).toBeUndefined();
    expect(t.account.engine).toBeUndefined();
    expect(t.engines[0]!.engine.stop).toHaveBeenCalled();
    expect(t.wipe).not.toHaveBeenCalled(); // the signing-out tab wipes
    expect(t.storage.getItem("tp.dataOwner")).toBe("user-a");
  });

  it("tp.account changed to another user: sign out here and leave that tab's cache alone", async () => {
    const t = await signedInA();
    t.storage.setItem("tp.account", JSON.stringify({ userId: "user-b", workspaceId: "ws-b", email: "b@example.com" }));
    t.events.dispatchEvent(storageEvent("tp.account"));
    expect(t.account.status).toBe("signedOut");
    expect(t.engines[0]!.engine.stop).toHaveBeenCalled();
    expect(t.wipe).not.toHaveBeenCalled();
    expect(cachedIn(t.storage).userId).toBe("user-b");
  });

  it("the whole storage cleared (key null) counts as removed", async () => {
    const t = await signedInA();
    t.storage.clear();
    t.events.dispatchEvent(storageEvent(null));
    expect(t.account.status).toBe("signedOut");
  });

  it("the same user re-cached, or another key, changes nothing", async () => {
    const t = await signedInA();
    t.storage.setItem("tp.account", JSON.stringify({ ...CACHED_A, email: "new@example.com" }));
    t.events.dispatchEvent(storageEvent("tp.account"));
    t.events.dispatchEvent(storageEvent("something.else"));
    expect(t.account.status).toBe("signedIn");
    expect(t.engines[0]!.engine.stop).not.toHaveBeenCalled();
  });

  it("is ignored while signed out", async () => {
    const events = new EventTarget();
    const t = setup({ events });
    await t.account.start();
    t.storage.setItem("tp.account", JSON.stringify(CACHED_A));
    events.dispatchEvent(storageEvent("tp.account"));
    expect(t.account.status).toBe("signedOut");
    expect(t.newEngine).not.toHaveBeenCalled();
  });
});

describe("pending sign-out marker (tp.signOutPending)", () => {
  it("is set before the API call and removed when the server answers", async () => {
    const t = setup();
    await t.account.signedIn(ME_A);
    const answer = deferred<Result<void>>();
    vi.mocked(t.auth.signOut).mockReturnValue(answer.promise);
    const done = t.account.signOut();
    expect(t.storage.getItem("tp.signOutPending")).toBe("this");
    answer.resolve(ok(undefined));
    await done;
    expect(t.storage.getItem("tp.signOutPending")).toBeNull();
  });

  it("a 401 answer also clears it (the session was already gone)", async () => {
    const t = setup();
    await t.account.signedIn(ME_A);
    vi.mocked(t.auth.signOut).mockResolvedValue(err("unauthenticated"));
    await t.account.signOut();
    expect(t.storage.getItem("tp.signOutPending")).toBeNull();
  });

  it("stays when the call fails or is aborted at the 5 s cap; signOutAll records 'all'", async () => {
    vi.useFakeTimers();
    try {
      const t = setup();
      await t.account.signedIn(ME_A);
      vi.mocked(t.auth.signOut).mockResolvedValue(err("network"));
      await t.account.signOut();
      expect(t.storage.getItem("tp.signOutPending")).toBe("this");

      await t.account.signedIn(ME_A);
      expect(t.storage.getItem("tp.signOutPending")).toBeNull(); // a new session replaced the old cookie
      vi.mocked(t.auth.signOutAll).mockReturnValue(new Promise(() => {}));
      const p = t.account.signOutAll();
      await vi.advanceTimersByTimeAsync(5000);
      await p;
      expect(t.storage.getItem("tp.signOutPending")).toBe("all");
    } finally {
      vi.useRealTimers();
    }
  });

  it("start() repeats the sign-out before me() and before showing the cached account, then clears it", async () => {
    const storage = new MemoryStorage();
    storage.setItem("tp.signOutPending", "this");
    const t = setup({ storage, cached: CACHED_A, me: async () => ok(ME_A) });
    const started = t.account.start();
    expect(t.account.status).toBe("loading"); // nothing cached is shown while the sign-out runs
    await started;
    expect(t.auth.signOut).toHaveBeenCalledTimes(1);
    expect(t.auth.me).not.toHaveBeenCalled();
    expect(t.newEngine).not.toHaveBeenCalled();
    expect(t.account.status).toBe("signedOut");
    expect(t.account.offline).toBe(false);
    expect(storage.getItem("tp.signOutPending")).toBeNull();
  });

  it("start() repeats a sign-out of every device with signOutAll", async () => {
    const storage = new MemoryStorage();
    storage.setItem("tp.signOutPending", "all");
    const t = setup({ storage });
    await t.account.start();
    expect(t.auth.signOutAll).toHaveBeenCalledTimes(1);
    expect(t.auth.signOut).not.toHaveBeenCalled();
    expect(storage.getItem("tp.signOutPending")).toBeNull();
  });

  it("beforeSignIn() waits for settled(), retries the unconfirmed sign-out, and drops the marker on success", async () => {
    vi.useFakeTimers();
    try {
      const storage = new MemoryStorage();
      const t = setup({ storage });
      await t.account.signedIn(ME_A);
      vi.mocked(t.auth.signOut).mockReturnValueOnce(new Promise(() => {})); // aborted at 5 s
      void t.account.signOut();
      let ready = false;
      void t.account.beforeSignIn().then(() => (ready = true));
      await vi.advanceTimersByTimeAsync(4999);
      expect(ready).toBe(false); // still the pending sign-out
      await vi.advanceTimersByTimeAsync(1);
      expect(ready).toBe(true); // the retry (default fake) answered 204 at once
      expect(t.auth.signOut).toHaveBeenCalledTimes(2); // the original call and one retry
      expect(storage.getItem("tp.signOutPending")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("beforeSignIn() retries only when a marker is present, with the recorded kind", async () => {
    const plain = setup();
    await plain.account.beforeSignIn();
    expect(plain.auth.signOut).not.toHaveBeenCalled();
    expect(plain.auth.signOutAll).not.toHaveBeenCalled();

    const storage = new MemoryStorage();
    storage.setItem("tp.signOutPending", "all");
    const t = setup({ storage });
    await t.account.beforeSignIn();
    expect(t.auth.signOutAll).toHaveBeenCalledTimes(1);
    expect(t.auth.signOut).not.toHaveBeenCalled();
    expect(storage.getItem("tp.signOutPending")).toBeNull();
  });

  it("a failed retry keeps the marker but lets the sign-in proceed; signedIn() then drops it", async () => {
    const storage = new MemoryStorage();
    storage.setItem("tp.signOutPending", "this");
    const t = setup({ storage });
    vi.mocked(t.auth.signOut).mockResolvedValue(err("network"));
    await t.account.beforeSignIn(); // resolves: the sign-in is not blocked
    expect(t.auth.signOut).toHaveBeenCalledTimes(1);
    expect(storage.getItem("tp.signOutPending")).toBe("this"); // a failed sign-in leaves it for the next start
    await t.account.signedIn(ME_B);
    expect(storage.getItem("tp.signOutPending")).toBeNull(); // the new session must not be signed out
  });

  it("a retry that times out is aborted at 5 s and the sign-in proceeds", async () => {
    vi.useFakeTimers();
    try {
      const storage = new MemoryStorage();
      storage.setItem("tp.signOutPending", "this");
      const t = setup({ storage });
      let seen: AbortSignal | undefined;
      vi.mocked(t.auth.signOut).mockImplementation((signal) => {
        seen = signal;
        return new Promise(() => {});
      });
      let ready = false;
      void t.account.beforeSignIn().then(() => (ready = true));
      await vi.advanceTimersByTimeAsync(5000);
      expect(ready).toBe(true);
      expect(seen?.aborted).toBe(true);
      expect(storage.getItem("tp.signOutPending")).toBe("this");
    } finally {
      vi.useRealTimers();
    }
  });

  it("the OAuth path (leavingPage) never leaves a marker that a later start() would use on the new session", async () => {
    for (const answer of [ok(undefined), err<void>("network")]) {
      const storage = new MemoryStorage();
      storage.setItem("tp.signOutPending", "this");
      const t = setup({ storage });
      vi.mocked(t.auth.signOut).mockResolvedValue(answer);
      await t.account.beforeSignIn({ leavingPage: true });
      expect(t.auth.signOut).toHaveBeenCalledTimes(1); // tried with the old cookie first
      expect(storage.getItem("tp.signOutPending")).toBeNull();

      // The OAuth callback lands on a fresh page: a new controller over the same storage.
      const next = setup({ storage, me: async () => ok(ME_B) });
      await next.account.start();
      expect(next.auth.signOut).not.toHaveBeenCalled();
      expect(next.auth.signOutAll).not.toHaveBeenCalled();
      expect(next.account.status).toBe("signedIn");
      expect(next.account.account?.userId).toBe("user-b");
    }
  });

  it("start() with the marker and tp.account still set finishes the interrupted local sign-out first", async () => {
    const storage = new MemoryStorage();
    storage.setItem("tp.signOutPending", "this");
    storage.setItem("tp.dataOwner", "user-a");
    const t = setup({ storage, cached: CACHED_A, me: async () => ok(ME_A) });
    vi.mocked(t.auth.signOut).mockImplementation(async () => {
      t.calls.push("api.signOut");
      return ok(undefined);
    });
    await t.account.start();
    expect(t.calls).toEqual(["wipe", "api.signOut"]); // local data gone before the network
    expect(storage.getItem("tp.account")).toBeNull();
    expect(storage.getItem("tp.dataOwner")).toBeNull();
    expect(storage.getItem("tp.signOutPending")).toBeNull();
    expect(t.newEngine).not.toHaveBeenCalled();
    expect(t.account.status).toBe("signedOut");
  });

  it("an interrupted local sign-out whose wipe fails again keeps the data owner", async () => {
    const storage = new MemoryStorage();
    storage.setItem("tp.signOutPending", "this");
    storage.setItem("tp.dataOwner", "user-a");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const t = setup({
      storage,
      cached: CACHED_A,
      wipe: async () => {
        throw new Error("browser error");
      },
    });
    await t.account.start();
    log.mockRestore();
    expect(storage.getItem("tp.account")).toBeNull();
    expect(storage.getItem("tp.dataOwner")).toBe("user-a"); // the next sign-in of anyone else wipes
    expect(t.account.status).toBe("signedOut");
  });

  it("start() whose repeated sign-out fails again stays signedOut (offline) and keeps the marker", async () => {
    vi.useFakeTimers();
    try {
      const storage = new MemoryStorage();
      storage.setItem("tp.signOutPending", "this");
      const t = setup({ storage, cached: CACHED_A, me: async () => ok(ME_A) });
      let seen: AbortSignal | undefined;
      vi.mocked(t.auth.signOut).mockImplementation((signal) => {
        seen = signal;
        return new Promise(() => {});
      });
      const started = t.account.start();
      await vi.advanceTimersByTimeAsync(5000); // the same 5 s cap
      await started;
      expect(seen?.aborted).toBe(true);
      expect(t.account.status).toBe("signedOut");
      expect(t.account.offline).toBe(true);
      expect(t.auth.me).not.toHaveBeenCalled();
      expect(storage.getItem("tp.signOutPending")).toBe("this");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("signedIn(me)", () => {
  it("caches the account and starts an engine", async () => {
    const t = setup();
    await t.account.start();
    await t.account.signedIn(ME_A);
    expect(t.account.status).toBe("signedIn");
    expect(t.account.offline).toBe(false);
    expect(cachedIn(t.storage)).toEqual(CACHED_A);
    expect(t.engines).toHaveLength(1);
    expect(t.wipe).not.toHaveBeenCalled();
  });

  it("with a different cached userId wipes before caching", async () => {
    const order: string[] = [];
    const storage = new MemoryStorage();
    const t = setup({
      storage,
      cached: CACHED_A,
      wipe: async () => {
        order.push(`wipe (cache still ${cachedIn(storage)?.userId})`);
      },
    });
    await t.account.signedIn(ME_B);
    order.push(`cached ${cachedIn(t.storage).userId}`);
    expect(order).toEqual(["wipe (cache still user-a)", "cached user-b"]);
  });

  it("after an authLost() by user A, user B signing in wipes A's data", async () => {
    const t = setup({ cached: CACHED_A, me: async () => ok(ME_A) });
    await t.account.start();
    t.account.authLost();
    expect(t.storage.getItem("tp.account")).toBeNull();
    await t.account.signedIn(ME_B);
    expect(t.wipe).toHaveBeenCalledTimes(1);
    expect(t.account.account?.userId).toBe("user-b");
  });

  it("after an authLost() by user A, A signing in again keeps the local data", async () => {
    const t = setup({ cached: CACHED_A, me: async () => ok(ME_A) });
    await t.account.start();
    t.account.authLost();
    await t.account.signedIn(ME_A);
    expect(t.wipe).not.toHaveBeenCalled();
    expect(t.account.status).toBe("signedIn");
    expect(t.engines).toHaveLength(2);
  });

  it("for the user already signed in keeps the running engine", async () => {
    const t = setup();
    await t.account.signedIn(ME_A);
    await t.account.signedIn(ME_A);
    expect(t.engines).toHaveLength(1);
  });

  it("still signs in when the wipe rejects, and marks the data owner unknown", async () => {
    const t = setup({
      cached: CACHED_A,
      wipe: async () => {
        throw new Error("blocked");
      },
    });
    t.storage.setItem("tp.dataOwner", "user-a");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await t.account.signedIn(ME_B);
    expect(t.account.account?.userId).toBe("user-b");
    expect(cachedIn(t.storage).userId).toBe("user-b");
    expect(t.storage.getItem("tp.dataOwner")).toBe("unknown");
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });

  it("after a failed wipe, even the previous owner signing in again wipes first", async () => {
    const storage = new MemoryStorage();
    storage.setItem("tp.account", JSON.stringify(CACHED_A));
    let fail = true;
    const wipe = async () => {
      if (fail) throw new Error("blocked");
    };
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const t1 = setup({ storage, wipe });
    await t1.account.signedIn(ME_B); // B on top of A's data; the wipe fails
    expect(storage.getItem("tp.dataOwner")).toBe("unknown");
    fail = false;
    const calls: string[] = [];
    const t2 = setup({ storage, wipe: async () => void calls.push("wipe") });
    await t2.account.signedIn(ME_A);
    expect(calls).toEqual(["wipe"]);
    expect(storage.getItem("tp.dataOwner")).toBe("user-a");
    log.mockRestore();
  });

});

describe("start() with leftover data of another user", () => {
  const seed = (owner: string) => {
    const storage = new MemoryStorage();
    storage.setItem("tp.account", JSON.stringify({ userId: "user-b", workspaceId: "ws-b", email: "b@example.com" }));
    storage.setItem("tp.dataOwner", owner);
    return storage;
  };

  it.each(["user-a", "unknown"])("owner %s: wipes before B's engine is created, then signs in", async (owner) => {
    const storage = seed(owner);
    const t = setup({ storage, me: async () => ok(ME_B) });
    const started = t.account.start();
    expect(t.account.status).toBe("loading"); // the one case that waits (local work only)
    await started;
    expect(t.wipe).toHaveBeenCalledTimes(1);
    expect(t.newEngine).toHaveBeenCalledTimes(1);
    expect(t.wipe.mock.invocationCallOrder[0]).toBeLessThan(t.newEngine.mock.invocationCallOrder[0]!);
    expect(t.account.status).toBe("signedIn");
    expect(storage.getItem("tp.dataOwner")).toBe("user-b");
  });

  it("works offline: the retry needs no network", async () => {
    const t = setup({ storage: seed("user-a"), me: async () => err("network") });
    await t.account.start();
    expect(t.wipe).toHaveBeenCalledTimes(1);
    expect(t.account.status).toBe("signedIn");
    expect(t.account.offline).toBe(true);
  });

  it("when the wipe fails again the owner stays unknown and B still signs in", async () => {
    const storage = seed("user-a");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const t = setup({
      storage,
      me: async () => ok(ME_B),
      wipe: async () => {
        throw new Error("blocked");
      },
    });
    await t.account.start();
    expect(t.account.status).toBe("signedIn");
    expect(storage.getItem("tp.dataOwner")).toBe("unknown");
    log.mockRestore();
  });

  it("the normal case (owner is the account) still decides signedIn synchronously, without a wipe", async () => {
    const storage = seed("user-b");
    const t = setup({ storage, me: async () => ok(ME_B) });
    const started = t.account.start();
    expect(t.account.status).toBe("signedIn");
    await started;
    expect(t.wipe).not.toHaveBeenCalled();
  });
});

describe("signOut() / signOutAll()", () => {
  it("clears the cached forecast with the local data (weather spec §9), and a blocked storage only warns", async () => {
    const t = setup({ cached: CACHED_A, me: async () => ok(ME_A) });
    await t.account.start();
    t.storage.setItem("tp.weather.v1", "{}");
    await t.account.signOut();
    expect(t.storage.getItem("tp.weather.v1")).toBeNull();

    const u = setup({ cached: CACHED_A, me: async () => ok(ME_A) });
    await u.account.start();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(u.storage, "removeItem").mockImplementation((k) => {
      if (k === "tp.weather.v1") throw new Error("blocked");
    });
    await u.account.signOut();
    expect(warn).toHaveBeenCalled();
    expect(u.account.status).toBe("signedOut");
    warn.mockRestore();
  });

  it("calls the API, stops the engine, wipes, clears the cache, in that order", async () => {
    const t = setup({ cached: CACHED_A, me: async () => ok(ME_A) });
    await t.account.start();
    await t.account.signOut();
    expect(t.calls).toEqual(["api.signOut", "engine.stop", "wipe"]);
    expect(t.storage.getItem("tp.account")).toBeNull();
    expect(t.account.status).toBe("signedOut");
    expect(t.account.account).toBeUndefined();
    expect(t.account.engine).toBeUndefined();
  });

  it("signOutAll() calls the sign-out-all endpoint", async () => {
    const t = setup({ cached: CACHED_A, me: async () => ok(ME_A) });
    await t.account.start();
    await t.account.signOutAll();
    expect(t.calls).toEqual(["api.signOutAll", "engine.stop", "wipe"]);
    expect(t.account.status).toBe("signedOut");
  });

  it("does not wait for a stalled server: local data is gone first, the API wait is capped at 5 s", async () => {
    vi.useFakeTimers();
    try {
      const t = setup();
      await t.account.signedIn(ME_A);
      let seen: AbortSignal | undefined;
      vi.mocked(t.auth.signOut).mockImplementation((signal) => {
        seen = signal;
        return new Promise(() => {}); // never answers
      });
      let finished = false;
      const p = t.account.signOut().then(() => (finished = true));
      await vi.advanceTimersByTimeAsync(0);
      expect(t.account.status).toBe("signedOut");
      expect(t.wipe).toHaveBeenCalledTimes(1);
      expect(t.storage.getItem("tp.account")).toBeNull();
      expect(finished).toBe(false); // still waiting for the (capped) API answer
      expect(seen?.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(5000);
      await p;
      expect(finished).toBe(true);
      expect(seen?.aborted).toBe(true); // the request itself is cancelled, not just forgotten
    } finally {
      vi.useRealTimers();
    }
  });

  it("a second session can sign out while the first sign-out still waits for its API call", async () => {
    vi.useFakeTimers();
    try {
      const t = setup();
      await t.account.signedIn(ME_A);
      vi.mocked(t.auth.signOut).mockReturnValueOnce(new Promise(() => {}));
      void t.account.signOut();
      await vi.advanceTimersByTimeAsync(0);
      await t.account.signedIn(ME_B);
      void t.account.signOut();
      await vi.advanceTimersByTimeAsync(0);
      expect(t.auth.signOut).toHaveBeenCalledTimes(2);
      expect(t.account.status).toBe("signedOut");
      await vi.advanceTimersByTimeAsync(5000);
    } finally {
      vi.useRealTimers();
    }
  });

  it("settled() is immediate without a sign-out, and waits for the pending one (<= 5 s) otherwise", async () => {
    vi.useFakeTimers();
    try {
      const t = setup();
      await t.account.signedIn(ME_A);
      let idle = false;
      void t.account.settled().then(() => (idle = true));
      await vi.advanceTimersByTimeAsync(0);
      expect(idle).toBe(true);

      let seen: AbortSignal | undefined;
      vi.mocked(t.auth.signOut).mockImplementation((signal) => {
        seen = signal;
        return new Promise(() => {});
      });
      void t.account.signOut();
      let settled = false;
      void t.account.settled().then(() => (settled = true));
      await vi.advanceTimersByTimeAsync(4999);
      expect(t.account.status).toBe("signedOut"); // the sign-in screen is up, but...
      expect(settled).toBe(false); // ...a new sign-in must still wait
      await vi.advanceTimersByTimeAsync(1);
      expect(settled).toBe(true);
      expect(seen?.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("settled() resolves as soon as the server answers", async () => {
    const t = setup();
    await t.account.signedIn(ME_A);
    const answer = deferred<Result<void>>();
    vi.mocked(t.auth.signOut).mockReturnValue(answer.promise);
    void t.account.signOut();
    let settled = false;
    void t.account.settled().then(() => (settled = true));
    await tick();
    expect(settled).toBe(false);
    answer.resolve(ok(undefined));
    await tick();
    expect(settled).toBe(true);
  });

  it("settled() covers an older sign-out even after a newer one started", async () => {
    vi.useFakeTimers();
    try {
      const t = setup();
      await t.account.signedIn(ME_A);
      vi.mocked(t.auth.signOut).mockReturnValueOnce(new Promise(() => {}));
      void t.account.signOut();
      await vi.advanceTimersByTimeAsync(0);
      await t.account.signedIn(ME_B);
      void t.account.signOut(); // answers at once (the default fake)
      await vi.advanceTimersByTimeAsync(0);
      let settled = false;
      void t.account.settled().then(() => (settled = true));
      await vi.advanceTimersByTimeAsync(4000);
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(1000);
      expect(settled).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("completes when the API is offline", async () => {
    const t = setup({ cached: CACHED_A, me: async () => ok(ME_A) });
    await t.account.start();
    vi.mocked(t.auth.signOut).mockResolvedValue(err("network"));
    await t.account.signOut();
    expect(t.account.status).toBe("signedOut");
    expect(t.wipe).toHaveBeenCalledTimes(1);
  });

  it("completes when the wipe rejects: cache cleared, engine stopped, signedOut", async () => {
    const t = setup({
      cached: CACHED_A,
      me: async () => ok(ME_A),
      wipe: async () => {
        throw new Error("browser error");
      },
    });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await t.account.start();
    await t.account.signOut();
    expect(t.account.status).toBe("signedOut");
    expect(t.storage.getItem("tp.account")).toBeNull();
    expect(t.engines[0]!.engine.stop).toHaveBeenCalled();
    log.mockRestore();
  });

  it("after a sign-out, a different user signing in does not wipe again", async () => {
    const t = setup({ cached: CACHED_A, me: async () => ok(ME_A) });
    await t.account.start();
    await t.account.signOut();
    await t.account.signedIn(ME_B);
    expect(t.wipe).toHaveBeenCalledTimes(1);
  });

  it("concurrent calls run one sequence", async () => {
    const t = setup({ cached: CACHED_A, me: async () => ok(ME_A) });
    await t.account.start();
    await Promise.all([t.account.signOut(), t.account.signOut()]);
    expect(t.auth.signOut).toHaveBeenCalledTimes(1);
    expect(t.wipe).toHaveBeenCalledTimes(1);
  });
});

describe("authLost()", () => {
  it("from the engine's onAuthError signs out without a wipe and keeps the data owner", async () => {
    const t = setup({ cached: CACHED_A, me: async () => ok(ME_A) });
    await t.account.start();
    t.engines[0]!.lost();
    expect(t.account.status).toBe("signedOut");
    expect(t.account.account).toBeUndefined();
    expect(t.account.engine).toBeUndefined();
    expect(t.storage.getItem("tp.account")).toBeNull();
    expect(t.engines[0]!.engine.stop).toHaveBeenCalled();
    expect(t.wipe).not.toHaveBeenCalled();
    expect(t.auth.signOut).not.toHaveBeenCalled();
  });

  it("leaves tp.account alone when another tab has stored a different user", async () => {
    const t = setup({ cached: CACHED_A, me: async () => ok(ME_A) });
    await t.account.start();
    const b = { userId: "user-b", workspaceId: "ws-b", email: "b@example.com" };
    t.storage.setItem("tp.account", JSON.stringify(b));
    t.account.authLost();
    expect(t.account.status).toBe("signedOut");
    expect(cachedIn(t.storage)).toEqual(b);
  });

  it("is ignored from an engine that was already replaced", async () => {
    const t = setup({ cached: CACHED_A, me: async () => ok(ME_B) });
    await t.account.start();
    t.engines[0]!.lost();
    expect(t.account.status).toBe("signedIn");
    expect(t.account.account?.userId).toBe("user-b");
  });

  it("is a no-op when already signed out", async () => {
    const t = setup({ me: async () => err("unauthenticated") });
    await t.account.start();
    t.account.authLost();
    expect(t.account.status).toBe("signedOut");
  });
});

describe("createAccountEngine", () => {
  it("wires both onAuthError and onAccessError (workspace gone or forbidden) to the same callback", () => {
    const lost = vi.fn();
    let opts: SyncEngineOptions | undefined;
    const stub = {} as SyncEngine;
    const e = createAccountEngine(CACHED_A, lost, () => {}, (o) => {
      opts = o;
      return stub;
    });
    expect(e).toBe(stub);
    expect(opts?.workspaceId).toBe("ws-a");
    expect(opts?.baseUrl).toBe("");
    opts?.onAuthError?.();
    expect(lost).toHaveBeenCalledTimes(1);
    opts?.onAccessError?.({ status: 404 });
    opts?.onAccessError?.({ status: 403 });
    expect(lost).toHaveBeenCalledTimes(3);
  });

  it("an onAccessError reaches authLost() through the controller", async () => {
    const t = setup({ cached: CACHED_A, me: async () => ok(ME_A) });
    await t.account.start();
    // The controller hands the engine one callback; createAccountEngine routes both errors to it.
    let opts: SyncEngineOptions | undefined;
    createAccountEngine(CACHED_A, t.engines[0]!.lost, () => {}, (o) => ((opts = o), {} as SyncEngine));
    opts?.onAccessError?.({ status: 404 });
    expect(t.account.status).toBe("signedOut");
    expect(t.wipe).not.toHaveBeenCalled();
  });
});

describe("upgrade notice", () => {
  it("the engine's upgrade-required raises upgradeRequired for the notice; reload() reloads", async () => {
    const t = setup({ cached: CACHED_A, me: async () => ok(ME_A) });
    await t.account.start();
    expect(t.account.upgradeRequired).toBe(false);
    t.engines[0]!.upgrade();
    expect(t.account.upgradeRequired).toBe(true);
    expect(t.reload).not.toHaveBeenCalled(); // visible: the person reloads from the notice
    t.account.reload();
    expect(t.reload).toHaveBeenCalledTimes(1);
  });

  it("a hidden tab reloads at once, with no notice", async () => {
    const t = setup({ cached: CACHED_A, me: async () => ok(ME_A), hidden: () => true });
    await t.account.start();
    t.engines[0]!.upgrade();
    expect(t.reload).toHaveBeenCalledTimes(1);
    expect(t.account.upgradeRequired).toBe(false);
  });

  it("is ignored from an engine that was already replaced", async () => {
    const t = setup({ cached: CACHED_A, me: async () => ok(ME_B) }); // another user: the engine is replaced
    await t.account.start();
    expect(t.engines).toHaveLength(2);
    t.engines[0]!.upgrade();
    expect(t.account.upgradeRequired).toBe(false);
    t.engines[1]!.upgrade();
    expect(t.account.upgradeRequired).toBe(true);
  });

  it("createAccountEngine routes the engine's onUpgradeRequired to its callback", () => {
    const upgrade = vi.fn();
    let opts: SyncEngineOptions | undefined;
    createAccountEngine(CACHED_A, () => {}, upgrade, (o) => ((opts = o), {} as SyncEngine));
    opts?.onUpgradeRequired?.(9);
    expect(upgrade).toHaveBeenCalledTimes(1);
  });
});

describe("engine start failure", () => {
  it("is logged while the engine is current, silent once it was stopped", async () => {
    const t = setup({ cached: CACHED_A, me: async () => ok(ME_A) });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    t.newEngine.mockImplementationOnce(() => {
      const e = fakeEngine();
      e.start.mockRejectedValue(new Error("boom"));
      return e;
    });
    await t.account.start();
    await tick();
    expect(log).toHaveBeenCalledWith("sync engine failed to start", expect.any(Error));
    log.mockClear();

    const t2 = setup({ cached: CACHED_A, me: async () => ok(ME_A) });
    t2.newEngine.mockImplementationOnce(() => {
      const e = fakeEngine();
      e.start.mockRejectedValue(new Error("stopped"));
      return e;
    });
    const started = t2.account.start();
    await t2.account.signOut(); // stops the engine before its start() rejection is handled
    await started;
    expect(log).not.toHaveBeenCalledWith("sync engine failed to start", expect.anything());
    log.mockRestore();
  });
});

describe("pendingChanges()", () => {
  it("is the engine's outbox length, 0 without an engine", async () => {
    const t = setup({ cached: CACHED_A, me: async () => ok(ME_A) });
    expect(t.account.pendingChanges()).toBe(0);
    await t.account.start();
    t.engines[0]!.engine.pending = 3;
    expect(t.account.pendingChanges()).toBe(3);
    t.account.authLost();
    expect(t.account.pendingChanges()).toBe(0);
  });
});

/**
 * A Web Lock manager in miniature, shared by the controllers of one test (tabs of one browser):
 * exclusive, granted in request order and asynchronously, like `navigator.locks`.
 */
function fakeLocks() {
  let tail: Promise<unknown> = Promise.resolve();
  const names: string[] = [];
  const locks = {
    request<T>(name: string, cb: () => Promise<T>): Promise<T> {
      names.push(name);
      const run = tail.then(cb);
      tail = run.catch(() => {});
      return run;
    },
  };
  /** Another tab holds the lock until the returned function is called. */
  const hold = () => {
    const d = deferred<void>();
    void locks.request("tp.auth", () => d.promise);
    return () => d.resolve();
  };
  return { locks, names, hold };
}

/** Records every value of the reactive `status`; call the returned function to stop and read. */
function trackStatus(account: { readonly status: string }) {
  const seen: string[] = [];
  const stop = $effect.root(() => {
    $effect(() => {
      seen.push(account.status);
    });
  });
  flushSync();
  return () => {
    flushSync();
    stop();
    return seen;
  };
}

describe("refreshMe()", () => {
  it("200 updates the cached email and returns Me (the engine keeps running)", async () => {
    const t = setup({ cached: CACHED_A, me: async () => ok(ME_A) });
    await t.account.start();
    const fresh: Me = { ...ME_A, user: { ...ME_A.user, email: "new@example.com", hasPassword: false, providers: ["github"] } };
    vi.mocked(t.auth.me).mockResolvedValueOnce(ok(fresh));
    expect(await t.account.refreshMe()).toEqual(ok(fresh));
    expect(t.account.account?.email).toBe("new@example.com");
    expect(cachedIn(t.storage).email).toBe("new@example.com");
    expect(t.engines).toHaveLength(1);
    expect(t.account.engine).toBe(t.engines[0]!.engine);
  });

  it("401 signs out (authLost): cache cleared, no wipe", async () => {
    const t = setup({ cached: CACHED_A, me: async () => ok(ME_A) });
    await t.account.start();
    vi.mocked(t.auth.me).mockResolvedValueOnce(err("unauthenticated"));
    expect(await t.account.refreshMe()).toEqual(err("unauthenticated"));
    expect(t.account.status).toBe("signedOut");
    expect(t.storage.getItem("tp.account")).toBeNull();
    expect(t.engines[0]!.engine.stop).toHaveBeenCalled();
    expect(t.wipe).not.toHaveBeenCalled();
  });

  it("a network failure is returned and keeps the account (marked offline)", async () => {
    const t = setup({ cached: CACHED_A, me: async () => ok(ME_A) });
    await t.account.start();
    vi.mocked(t.auth.me).mockResolvedValueOnce(err("network"));
    expect(await t.account.refreshMe()).toEqual(err("network"));
    expect(t.account.status).toBe("signedIn");
    expect(t.account.offline).toBe(true);
    expect(cachedIn(t.storage)).toEqual(CACHED_A);
  });

  it("during a sign-out's local part it never starts an engine", async () => {
    const wipe = deferred<void>();
    const t = setup({ cached: CACHED_A, me: async () => ok(ME_A), wipe: () => wipe.promise });
    await t.account.start();
    const signedOut = t.account.signOut();
    await tick(); // engine stopped, wipe running, status still signedIn
    expect(t.account.status).toBe("signedIn");
    expect(await t.account.refreshMe()).toEqual(ok(ME_A));
    expect(t.engines).toHaveLength(1);
    expect(t.account.engine).toBeUndefined();
    wipe.resolve();
    await signedOut;
    expect(t.account.status).toBe("signedOut");
    expect(t.storage.getItem("tp.account")).toBeNull();
  });

  it("a late answer after a sign-out is not applied", async () => {
    const t = setup({ cached: CACHED_A, me: async () => ok(ME_A) });
    await t.account.start();
    const answer = deferred<Result<Me>>();
    vi.mocked(t.auth.me).mockReturnValueOnce(answer.promise);
    const refreshed = t.account.refreshMe();
    await t.account.signOut();
    answer.resolve(ok(ME_A));
    expect(await refreshed).toEqual(ok(ME_A));
    expect(t.account.status).toBe("signedOut");
    expect(t.storage.getItem("tp.account")).toBeNull();
    expect(t.engines).toHaveLength(1);
  });
});

describe("deleteAccount()", () => {
  async function signedInA(o: Parameters<typeof setup>[0] = {}) {
    const t = setup({ cached: CACHED_A, me: async () => ok(ME_A), ...o });
    await t.account.start();
    expect(t.storage.getItem("tp.dataOwner")).toBe("user-a");
    return t;
  }

  it("success: stops the engine, wipes, removes tp.account and tp.dataOwner, signedOut, no sign-out marker", async () => {
    const t = await signedInA();
    expect(await t.account.deleteAccount("123456")).toEqual(ok(undefined));
    expect(t.auth.confirmDelete).toHaveBeenCalledWith("123456", expect.any(AbortSignal));
    expect(t.calls).toEqual(["api.confirmDelete", "engine.stop", "wipe"]);
    expect(t.account.status).toBe("signedOut");
    expect(t.account.account).toBeUndefined();
    expect(t.account.engine).toBeUndefined();
    expect(t.storage.getItem("tp.account")).toBeNull();
    expect(t.storage.getItem("tp.dataOwner")).toBeNull();
    expect(t.storage.getItem("tp.signOutPending")).toBeNull();
    expect(t.auth.signOut).not.toHaveBeenCalled();
  });

  it("a 4401 (authLost) before the answer never shows the sign-in before the wipe finished", async () => {
    const wipe = deferred<void>();
    const t = await signedInA({ wipe: () => wipe.promise });
    const answer = deferred<Result<void>>();
    vi.mocked(t.auth.confirmDelete).mockReturnValueOnce(answer.promise);
    const statuses = trackStatus(t.account);
    const deleted = t.account.deleteAccount("123456");
    await tick();
    t.engines[0]!.lost(); // the server closes the socket right after the delete commits
    expect(t.account.status).toBe("signedIn"); // recorded, not applied
    expect(t.account.engine).toBe(t.engines[0]!.engine); // the engine keeps running for the call
    answer.resolve(ok(undefined));
    await tick();
    expect(t.wipe).toHaveBeenCalledTimes(1);
    expect(t.account.status).toBe("signedIn"); // the wipe is still running
    wipe.resolve();
    expect(await deleted).toEqual(ok(undefined));
    expect(statuses()).toEqual(["signedIn", "signedOut"]); // exactly one transition
    expect(t.storage.getItem("tp.account")).toBeNull();
    expect(t.storage.getItem("tp.dataOwner")).toBeNull();
  });

  it("another tab's sign-out (tp.account removed) during the call is recorded the same way", async () => {
    const events = new EventTarget();
    const wipe = deferred<void>();
    const t = await signedInA({ events, wipe: () => wipe.promise });
    const answer = deferred<Result<void>>();
    vi.mocked(t.auth.confirmDelete).mockReturnValueOnce(answer.promise);
    const deleted = t.account.deleteAccount("123456");
    await tick();
    t.storage.removeItem("tp.account"); // that tab got the 4401 first
    events.dispatchEvent(Object.assign(new Event("storage"), { key: "tp.account" }));
    expect(t.account.status).toBe("signedIn");
    answer.resolve(ok(undefined));
    await tick();
    expect(t.account.status).toBe("signedIn"); // still wiping
    wipe.resolve();
    await deleted;
    expect(t.account.status).toBe("signedOut");
    expect(t.storage.getItem("tp.dataOwner")).toBeNull();
  });

  it("invalid_code changes nothing: the same engine runs, no wipe, still signedIn", async () => {
    const t = await signedInA();
    vi.mocked(t.auth.confirmDelete).mockResolvedValueOnce(err("invalid_code"));
    expect(await t.account.deleteAccount("000000")).toEqual(err("invalid_code"));
    expect(t.account.status).toBe("signedIn");
    expect(t.account.engine).toBe(t.engines[0]!.engine);
    expect(t.engines).toHaveLength(1);
    expect(t.engines[0]!.engine.stop).not.toHaveBeenCalled();
    expect(t.wipe).not.toHaveBeenCalled();
    expect(cachedIn(t.storage)).toEqual(CACHED_A);
    expect(t.storage.getItem("tp.dataOwner")).toBe("user-a");
    t.engines[0]!.lost(); // after the call an authLost() acts again
    expect(t.account.status).toBe("signedOut");
  });

  it("a network failure after a recorded authLost applies it: signedOut, no wipe", async () => {
    const t = await signedInA();
    const answer = deferred<Result<void>>();
    vi.mocked(t.auth.confirmDelete).mockReturnValueOnce(answer.promise);
    const deleted = t.account.deleteAccount("123456");
    await tick();
    t.engines[0]!.lost(); // the delete committed, but its answer is lost to the network
    expect(t.account.status).toBe("signedIn");
    answer.resolve(err("network"));
    expect(await deleted).toEqual(err("network"));
    expect(t.account.status).toBe("signedOut");
    expect(t.engines[0]!.engine.stop).toHaveBeenCalled();
    expect(t.storage.getItem("tp.account")).toBeNull();
    expect(t.wipe).not.toHaveBeenCalled();
    expect(t.storage.getItem("tp.dataOwner")).toBe("user-a"); // authLost keeps the owner
  });

  it("a rejected call counts as a network failure", async () => {
    const t = await signedInA();
    vi.mocked(t.auth.confirmDelete).mockRejectedValueOnce(new Error("boom"));
    expect(await t.account.deleteAccount("123456")).toEqual(err("network"));
    expect(t.account.status).toBe("signedIn");
  });

  it("a never-answering call is aborted at 10 s: network, a recorded authLost applied, the lock released", async () => {
    const { locks } = fakeLocks();
    const storage = new MemoryStorage();
    const t = await signedInA({ storage, locks });
    vi.useFakeTimers(); // after start(), whose refresh waits on a real setTimeout(0)
    try {
      let seen: AbortSignal | undefined;
      vi.mocked(t.auth.confirmDelete).mockImplementationOnce((_code, signal) => {
        seen = signal;
        return new Promise(() => {});
      });
      let result: Result<void> | undefined;
      void t.account.deleteAccount("123456").then((r) => (result = r));
      await vi.advanceTimersByTimeAsync(0);
      t.engines[0]!.lost(); // maybe the delete committed after all
      const b = setup({ storage, locks });
      let ready = false;
      void b.account.beforeSignIn().then(() => (ready = true));
      await vi.advanceTimersByTimeAsync(9999);
      expect(result).toBeUndefined();
      expect(ready).toBe(false);
      expect(t.account.status).toBe("signedIn");
      await vi.advanceTimersByTimeAsync(1);
      expect(result).toEqual(err("network"));
      expect(seen?.aborted).toBe(true);
      expect(t.account.status).toBe("signedOut"); // the recorded authLost
      expect(t.wipe).not.toHaveBeenCalled();
      expect(ready).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a second call while one runs shares it and keeps its recorded loss", async () => {
    const t = await signedInA();
    const answer = deferred<Result<void>>();
    vi.mocked(t.auth.confirmDelete).mockReturnValueOnce(answer.promise);
    const first = t.account.deleteAccount("123456");
    await tick();
    t.engines[0]!.lost();
    const second = t.account.deleteAccount("123456");
    expect(second).toBe(first);
    answer.resolve(err("network"));
    expect(await second).toEqual(err("network"));
    expect(t.auth.confirmDelete).toHaveBeenCalledTimes(1);
    expect(t.account.status).toBe("signedOut"); // the loss recorded before the second call still applies
    // Once settled, a new call runs again.
    vi.mocked(t.auth.confirmDelete).mockResolvedValueOnce(err("unauthenticated"));
    expect(await t.account.deleteAccount("123456")).toEqual(err("unauthenticated"));
    expect(t.auth.confirmDelete).toHaveBeenCalledTimes(2);
  });

  it("a refreshMe() 401 during a successful delete is recorded, not applied", async () => {
    const wipe = deferred<void>();
    const t = await signedInA({ wipe: () => wipe.promise });
    const answer = deferred<Result<void>>();
    vi.mocked(t.auth.confirmDelete).mockReturnValueOnce(answer.promise);
    const statuses = trackStatus(t.account);
    const deleted = t.account.deleteAccount("123456");
    await tick();
    vi.mocked(t.auth.me).mockResolvedValueOnce(err("unauthenticated"));
    expect(await t.account.refreshMe()).toEqual(err("unauthenticated"));
    expect(t.account.status).toBe("signedIn");
    expect(cachedIn(t.storage)).toEqual(CACHED_A);
    answer.resolve(ok(undefined));
    await tick();
    expect(t.account.status).toBe("signedIn"); // wiping
    wipe.resolve();
    expect(await deleted).toEqual(ok(undefined));
    expect(statuses()).toEqual(["signedIn", "signedOut"]);
    expect(t.storage.getItem("tp.dataOwner")).toBeNull(); // the delete's teardown, not authLost (which keeps it)
  });
});

describe("cross-tab lock tp.auth", () => {
  it("a sign-in in tab B waits for tab A's sign-out answer; A's answer clears the marker, so B does not retry", async () => {
    const { locks, names } = fakeLocks();
    const storage = new MemoryStorage();
    const a = setup({ storage, locks });
    await a.account.signedIn(ME_A);
    const answer = deferred<Result<void>>();
    vi.mocked(a.auth.signOut).mockReturnValueOnce(answer.promise);
    void a.account.signOut();
    await tick();
    expect(a.account.status).toBe("signedOut");
    expect(a.auth.signOut).toHaveBeenCalledTimes(1);

    const b = setup({ storage, locks }); // another tab: its own settled() knows nothing of A
    let ready = false;
    void b.account.beforeSignIn().then(() => (ready = true));
    await tick();
    expect(ready).toBe(false);
    answer.resolve(ok(undefined));
    await tick();
    expect(ready).toBe(true);
    expect(b.auth.signOut).not.toHaveBeenCalled();
    expect(storage.getItem("tp.signOutPending")).toBeNull();
    expect(names).toEqual(["tp.auth", "tp.auth"]);
  });

  it("the local teardown of a sign-out does not wait for the lock, only the API call does", async () => {
    const { locks, hold } = fakeLocks();
    const t = setup({ locks });
    await t.account.signedIn(ME_A);
    const release = hold(); // a stalled other tab
    let finished = false;
    void t.account.signOut().then(() => (finished = true));
    await tick();
    expect(t.account.status).toBe("signedOut");
    expect(t.wipe).toHaveBeenCalledTimes(1);
    expect(t.storage.getItem("tp.account")).toBeNull();
    expect(t.auth.signOut).not.toHaveBeenCalled();
    expect(t.storage.getItem("tp.signOutPending")).toBe("this");
    release();
    await tick();
    expect(t.auth.signOut).toHaveBeenCalledTimes(1);
    expect(finished).toBe(true);
    expect(t.storage.getItem("tp.signOutPending")).toBeNull();
  });

  it("start()'s retry of an unconfirmed sign-out holds the lock (status stays loading meanwhile)", async () => {
    const { locks } = fakeLocks();
    const storage = new MemoryStorage();
    const a = setup({ storage, locks });
    await a.account.signedIn(ME_A);
    const answer = deferred<Result<void>>();
    vi.mocked(a.auth.signOut).mockReturnValueOnce(answer.promise);
    void a.account.signOut();
    await tick();

    const b = setup({ storage, locks });
    const started = b.account.start();
    await tick();
    expect(b.auth.signOut).not.toHaveBeenCalled();
    expect(b.account.status).toBe("loading");
    answer.resolve(err("network")); // A's call failed: the marker stays for B's retry
    await started;
    expect(b.auth.signOut).toHaveBeenCalledTimes(1);
    expect(b.auth.me).not.toHaveBeenCalled();
    expect(b.account.status).toBe("signedOut");
    expect(storage.getItem("tp.signOutPending")).toBeNull();
  });

  it("beforeSignIn() holds the lock for its retry: another tab's sign-out call waits for it", async () => {
    const { locks } = fakeLocks();
    const storage = new MemoryStorage();
    storage.setItem("tp.signOutPending", "this");
    const b = setup({ storage, locks });
    const retry = deferred<Result<void>>();
    vi.mocked(b.auth.signOut).mockReturnValueOnce(retry.promise);
    const ready = b.account.beforeSignIn();
    await tick();
    expect(b.auth.signOut).toHaveBeenCalledTimes(1);

    const a = setup({ storage, locks });
    await a.account.signedIn(ME_A);
    void a.account.signOut();
    await tick();
    expect(a.account.status).toBe("signedOut");
    expect(a.auth.signOut).not.toHaveBeenCalled();
    retry.resolve(ok(undefined));
    await ready;
    await tick();
    expect(a.auth.signOut).toHaveBeenCalledTimes(1);
  });

  it("deleteAccount() holds the lock: a sign-in in another tab waits for the answer", async () => {
    const { locks } = fakeLocks();
    const storage = new MemoryStorage();
    const a = setup({ storage, locks, cached: CACHED_A, me: async () => ok(ME_A) });
    await a.account.start();
    const answer = deferred<Result<void>>();
    vi.mocked(a.auth.confirmDelete).mockReturnValueOnce(answer.promise);
    const deleted = a.account.deleteAccount("123456");
    await tick();
    expect(a.auth.confirmDelete).toHaveBeenCalledTimes(1);

    const b = setup({ storage, locks });
    let ready = false;
    void b.account.beforeSignIn().then(() => (ready = true));
    await tick();
    expect(ready).toBe(false);
    answer.resolve(ok(undefined));
    await deleted;
    await tick();
    expect(ready).toBe(true);
  });

  it("deleteAccount() keeps the lock through its teardown: another tab's sign-in waits for the wipe", async () => {
    const { locks } = fakeLocks();
    const storage = new MemoryStorage();
    const wipe = deferred<void>();
    const a = setup({ storage, locks, cached: CACHED_A, me: async () => ok(ME_A), wipe: () => wipe.promise });
    await a.account.start();
    const deleted = a.account.deleteAccount("123456");
    await tick();
    expect(a.wipe).toHaveBeenCalledTimes(1); // the answer came, the teardown runs

    const b = setup({ storage, locks });
    let ready = false;
    void b.account.beforeSignIn().then(() => (ready = true));
    await tick();
    expect(ready).toBe(false);
    wipe.resolve();
    await deleted;
    await tick();
    expect(ready).toBe(true);
    expect(storage.getItem("tp.account")).toBeNull();
  });

  it("the local part of a sign-out leaves keys another tab wrote meanwhile (it signed in as someone else)", async () => {
    const wipe = deferred<void>();
    const t = setup({ cached: CACHED_A, me: async () => ok(ME_A), wipe: () => wipe.promise });
    await t.account.start();
    const signedOut = t.account.signOut();
    await tick();
    const b = JSON.stringify({ userId: "user-b", workspaceId: "ws-b", email: "b@example.com" });
    t.storage.setItem("tp.account", b);
    t.storage.setItem("tp.dataOwner", "user-b");
    wipe.resolve();
    await signedOut;
    expect(t.account.status).toBe("signedOut");
    expect(t.storage.getItem("tp.account")).toBe(b);
    expect(t.storage.getItem("tp.dataOwner")).toBe("user-b");
  });

  it("defaults to navigator.locks", async () => {
    expect(navigator.locks).toBeDefined();
    const storage = new MemoryStorage();
    const a = setup({ storage, locks: undefined });
    await a.account.signedIn(ME_A);
    const answer = deferred<Result<void>>();
    vi.mocked(a.auth.signOut).mockReturnValueOnce(answer.promise);
    const signedOut = a.account.signOut();
    const b = setup({ storage, locks: undefined });
    let ready = false;
    const signingIn = b.account.beforeSignIn().then(() => (ready = true));
    await tick();
    expect(a.auth.signOut).toHaveBeenCalledTimes(1);
    expect(ready).toBe(false);
    answer.resolve(ok(undefined));
    await Promise.all([signedOut, signingIn]);
    expect(ready).toBe(true);
  });
});

describe("M5d: attachments in the cached account (A35, A6) and the device store's wipe (A17)", () => {
  it("me()'s attachments and storageQuota are cached with the account and read back offline", async () => {
    const t = setup({ me: async () => ok({ ...ME_A, attachments: true, storageQuota: 10 * GB }) });
    await t.account.start();
    expect(t.account.account).toEqual({ ...CACHED_A, storageQuota: 10 * GB });
    expect(cachedIn(t.storage)).toEqual({ ...CACHED_A, storageQuota: 10 * GB });
    const offline = setup({ storage: t.storage, me: async () => err<Me>("network") });
    await offline.account.start();
    expect(offline.account.account).toMatchObject({ attachments: true, storageQuota: 10 * GB });
  });

  it("a refresh that turns attachments off updates the cache; a cache without the fields reads as off and 0", async () => {
    const t = setup({ cached: CACHED_A, me: async () => ok({ ...ME_A, attachments: false, storageQuota: 0 }) });
    await t.account.start();
    expect(t.account.account).toMatchObject({ attachments: false, storageQuota: 0 });
    expect(cachedIn(t.storage)).toMatchObject({ attachments: false, storageQuota: 0 });
    const old = setup({ cached: { userId: "user-a", workspaceId: "ws-a", email: "a@example.com" } as CachedAccount, me: async () => err<Me>("network") });
    await old.account.start();
    expect(old.account.account).toEqual({ userId: "user-a", workspaceId: "ws-a", email: "a@example.com", attachments: false, storageQuota: 0 });
  });

  it("the default wipe deletes the device store todopia-blobs with the main database", async () => {
    const main = await new Promise<IDBDatabase>((resolve) => {
      const r = indexedDB.open("todopia");
      r.onsuccess = () => resolve(r.result);
    });
    main.onversionchange = () => main.close();
    const blobs = await openBlobs();
    await blobs.put("a", "p", new Blob(["p"]));
    const storage = new MemoryStorage();
    storage.setItem("tp.account", JSON.stringify(CACHED_A));
    const auth = { me: vi.fn(async () => err<Me>("network")), signOut: vi.fn(async () => ok(undefined)) } as unknown as AuthClient;
    const engine = Object.assign({ pending: 0, start: vi.fn(async () => {}), stop: vi.fn(async () => {}) }) as unknown as SyncEngine;
    const account = createAccount({ auth, storage, newEngine: () => engine, locks: null });
    await account.start();
    await account.signOut();
    const names = (await indexedDB.databases()).map((d) => d.name);
    expect(names).not.toContain("todopia");
    expect(names).not.toContain("todopia-blobs");
  });
});
