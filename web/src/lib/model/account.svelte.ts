import type { AuthClient, Me, Result } from "../auth";
import { BLOBS_DB, LIFE_BOOKS_DB, LIFE_PHOTOS_DB } from "../blob/name";
import { WEATHER_CACHE_KEY } from "../weather/cache-key";
import { createSyncEngine, deleteLocalData, type SyncEngine, type SyncEngineOptions } from "../sync";

/** Who is signed in on this device. Cached in `localStorage` so the app renders without a round trip. */
export interface CachedAccount {
  userId: string;
  workspaceId: string;
  email: string;
  /** `Me.attachments` (M5d A35), for offline starts (a cache written before M5d reads as false). */
  attachments: boolean;
  /** `Me.storageQuota` in bytes (M5d A6), likewise (0). */
  storageQuota: number;
  /** `Me.calendars` (ADR 0084), likewise (absent: Google, all there was). */
  calendars?: readonly string[];
}

/** The local data of a session: the main database and the attachments' device store (M5d A17). */
function deleteAll(): Promise<void> {
  return Promise.all([undefined, BLOBS_DB, LIFE_PHOTOS_DB, LIFE_BOOKS_DB].map((name) => deleteLocalData(undefined, name))).then(() => {});
}

export type AccountStatus = "loading" | "signedOut" | "signedIn";

export interface Account {
  readonly status: AccountStatus;
  /** The signed-in account; set exactly while `status === "signedIn"`. */
  readonly account: CachedAccount | undefined;
  /**
   * The running sync engine. Undefined unless signed in, and also briefly while `status` is still
   * `signedIn` during a user switch (old engine stopped, wipe running), a sign-out and an account deletion.
   */
  readonly engine: SyncEngine | undefined;
  /** The last `me()` failed because the network was unreachable. */
  readonly offline: boolean;
  /**
   * The server needs a newer build (the engine's `onUpgradeRequired`; billing spec §5.3): the engine has halted and
   * queues edits locally, so the app shows "todopia was updated — reload to continue" with a Reload action. A tab
   * that is hidden when it arrives reloads at once instead and never sets this.
   */
  readonly upgradeRequired: boolean;
  /** Reload the page (the upgrade notice's action, `app.reload`). */
  reload(): void;
  /**
   * Decide the status. With a cached account it is `signedIn` before this returns (synchronously)
   * and the `me()` refresh is deferred to after the first render; the promise resolves when that
   * refresh has been applied. Without one, `me()` is called at once (aborted after 10 s: offline).
   * A sign-out whose API call never reached the server is retried first, before anything else.
   */
  start(): Promise<void>;
  /** A sign-in (or sign-up, reset, `me()`) succeeded: wipe another user's local data, cache, start the engine. */
  signedIn(me: Me): Promise<void>;
  /** Sign out of this device: API, stop the engine, wipe the local data, clear the cache. */
  signOut(): Promise<void>;
  /** Sign out of every device, then as `signOut()`. */
  signOutAll(): Promise<void>;
  /** The session is gone (engine 401 / 4401 / 403 / 404): stop the engine, clear the cache; local data stays. */
  authLost(): void;
  /**
   * Resolves when no sign-out is still waiting for the server (at most 5 s after it got the
   * `tp.auth` lock, which another tab's sign-out or deletion may hold for up to 5 s / 10 s).
   * Every new sign-in (sign-in, verify, reset submit, OAuth redirect) awaits it first: the
   * sign-out response clears the session cookie and must not land after the new session's.
   */
  settled(): Promise<void>;
  /**
   * Call before every request that creates a session (sign-in, verify, reset confirm) and before
   * navigating to an OAuth start URL. Awaits `settled()`; then, if a sign-out is still unconfirmed
   * (`tp.signOutPending`), repeats it while the old cookie is still in place (5 s cap) and drops
   * the marker only when the server answered. A failed retry does not block the sign-in: in the
   * page, `signedIn()` drops the marker once the new session exists. With `leavingPage` (the OAuth
   * full-page redirect, which never reaches `signedIn()` here) the marker is dropped after the
   * attempt either way, or the next `start()` would end the new session.
   */
  beforeSignIn(o?: { leavingPage?: boolean }): Promise<void>;
  /** The mutations the server has not acknowledged yet (what sign-out would lose). */
  pendingChanges(): number;
  /**
   * `me()` for the settings screen (10 s cap): 200 updates the cached account (or switches users,
   * as the start-up refresh does) and returns `Me` with `hasPassword` and `providers`; 401 is
   * `authLost()`. Not applied if a newer transition (sign-out, `authLost`) happened meanwhile.
   */
  refreshMe(): Promise<Result<Me>>;
  /**
   * Confirm the account deletion with the mailed code (holds the `tp.auth` lock for the call,
   * capped at 10 s, and the teardown; the engine keeps running for the call; a second call while
   * one runs shares it). An `authLost()` meanwhile (the server closes this session's socket
   * right after the delete commits) is recorded, not applied. Success: stop the engine, wipe,
   * clear `tp.account` and `tp.dataOwner`, `signedOut` (no `tp.signOutPending`: the session is
   * gone). Failure: nothing changes, except that a recorded `authLost()` is applied now.
   */
  deleteAccount(code: string): Promise<Result<void>>;
}

/** The part of the Web Locks API the controller uses (`navigator.locks`); exclusive locks only. */
export interface AuthLocks {
  request<T>(name: string, cb: () => Promise<T>): Promise<T>;
}

export interface AccountOptions {
  auth: AuthClient;
  /** Defaults to `localStorage`; without it (blocked storage) nothing is cached. */
  storage?: Storage;
  /** Delete the local data; defaults to the sync layer's `deleteLocalData` of `todopia` and of `todopia-blobs` (`lib/blob`'s `BLOBS_DB`). */
  wipe?: () => Promise<void>;
  /**
   * Create the engine of a signed-in account; `onAuthError` is its "this session is unusable" callback,
   * `onUpgradeRequired` its "the server needs a newer client" one.
   */
  newEngine: (account: CachedAccount, onAuthError: () => void, onUpgradeRequired: () => void) => SyncEngine;
  /** Where other tabs' `storage` events arrive; defaults to `window` (none outside a browser). */
  storageEvents?: Pick<EventTarget, "addEventListener">;
  /**
   * Serializes the session-ending calls of every tab (`tp.auth`). Defaults to `navigator.locks`
   * when present; `null` = no lock (only this tab's `settled()` orders a sign-in after a sign-out).
   */
  locks?: AuthLocks | null;
  /** Reloads the page; defaults to `location.reload()`. */
  reload?: () => void;
  /**
   * Called once, right after a cached account made a start `signedIn`; the refresh (`me()`) waits for what it returns:
   * until the app has rendered its first frame. Defaults to the next task (`setTimeout(0)`).
   */
  firstFrame?: (engine: SyncEngine) => Promise<void>;
  /** Whether the tab is hidden; defaults to `document.hidden` (false outside a browser). */
  hidden?: () => boolean;
}

/** The signed-in account. */
const ACCOUNT_KEY = "tp.account";
/**
 * Whose data is in IndexedDB. Unlike `tp.account` it survives `authLost()`, so a different user
 * signing in afterwards still triggers the wipe; it is removed only once the data is gone.
 */
const OWNER_KEY = "tp.dataOwner";
/** `tp.dataOwner` after a failed wipe: the database may hold several users' rows, so every sign-in wipes. */
const OWNER_UNKNOWN = "unknown";
/**
 * Set before a sign-out's API call and removed once the server has answered it: while present,
 * the server session may still be alive (the call was aborted or never arrived), so the next
 * `start()` repeats it before anything else. Its value names the call: `this` or `all` devices.
 */
const SIGN_OUT_PENDING_KEY = "tp.signOutPending";
type SignOutKind = "this" | "all";
/**
 * The Web Lock held by every call whose answer clears the session cookie (a sign-out, its retry,
 * the account deletion) until it settled, and taken by `beforeSignIn()`: a late `Set-Cookie` of
 * one tab must not clear the cookie of a sign-in in another.
 */
const AUTH_LOCK = "tp.auth";

/** How long a sign-out waits for the server's answer once the local data is already gone. */
const SIGN_OUT_API_TIMEOUT_MS = 5000;
/** How long `start()` waits for `me()`; then it is aborted and counts as a network failure. */
const ME_TIMEOUT_MS = 10_000;
/** How long `deleteAccount()` waits for the server (holding `tp.auth`); then it is aborted: `network`. */
const DELETE_TIMEOUT_MS = 10_000;

const NETWORK_ERROR: Result<never> = { ok: false, error: { code: "network" } };

/**
 * Runs `call` with a signal that aborts after `ms` (the request is really cancelled, so a late
 * Set-Cookie cannot arrive). Resolves with the call's result, or a network error when it was
 * aborted or rejected; never rejects.
 */
function callWithTimeout<T>(call: (signal: AbortSignal) => Promise<Result<T>>, ms: number): Promise<Result<T>> {
  return new Promise((resolve) => {
    const ctl = new AbortController();
    const done = (r: Result<T>) => {
      clearTimeout(timer);
      resolve(r);
    };
    const timer = setTimeout(() => {
      ctl.abort();
      done(NETWORK_ERROR);
    }, ms);
    call(ctl.signal).then(done, () => done(NETWORK_ERROR));
  });
}

/** Whether a sign-out answer means the server session is gone (401: it already was). */
function signOutLanded(r: Result<void>): boolean {
  return r.ok || r.error.code === "unauthenticated";
}

/**
 * The default engine factory: same origin, every "this engine cannot be used any more" signal
 * (401 / socket 4401, and 403 / 404 such as a workspace deleted in another tab) is `onLost`, and the
 * server's "upgrade required" is `onUpgradeRequired`.
 */
export function createAccountEngine(
  account: CachedAccount,
  onLost: () => void,
  onUpgradeRequired: () => void,
  create: (o: SyncEngineOptions) => SyncEngine = createSyncEngine,
): SyncEngine {
  return create({ workspaceId: account.workspaceId, baseUrl: "", onAuthError: onLost, onAccessError: onLost, onUpgradeRequired });
}

function defaultEvents(): Pick<EventTarget, "addEventListener"> | undefined {
  return typeof window === "undefined" ? undefined : window;
}

function defaultLocks(): AuthLocks | null {
  return typeof navigator === "undefined" ? null : (navigator.locks ?? null);
}

function defaultStorage(): Storage | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined; // blocked storage throws on access
  }
}

class AccountController implements Account {
  #status = $state<AccountStatus>("loading");
  #account = $state.raw<CachedAccount>();
  #engine = $state.raw<SyncEngine>();
  #offline = $state(false);
  #upgradeRequired = $state(false);

  readonly #auth: AuthClient;
  readonly #reload: () => void;
  readonly #hidden: () => boolean;
  readonly #firstFrame: (engine: SyncEngine) => Promise<void>;
  readonly #storage: Storage | undefined;
  readonly #wipe: () => Promise<void>;
  readonly #newEngine: AccountOptions["newEngine"];
  readonly #events: Pick<EventTarget, "addEventListener"> | undefined;
  readonly #locks: AuthLocks | null;
  /** Bumped by every transition, so a late `me()` answer cannot undo a newer decision. */
  #epoch = 0;
  #started = false;
  /** The local part of a sign-out (dedupes calls; ends before the server answer). */
  #leaving: Promise<void> | undefined;
  /** A whole sign-out including the wait for the server (`settled()`). */
  #signingOut: Promise<void> | undefined;
  /** The running `deleteAccount()` (a second call shares it). */
  #deletion: Promise<Result<void>> | undefined;
  /** A `deleteAccount()` runs: a lost session is recorded in `#lostWhileDeleting`, not applied. */
  #deleting = false;
  #lostWhileDeleting = false;

  constructor(o: AccountOptions) {
    this.#auth = o.auth;
    this.#storage = o.storage ?? defaultStorage();
    this.#wipe = o.wipe ?? deleteAll;
    this.#newEngine = o.newEngine;
    this.#events = o.storageEvents ?? defaultEvents();
    this.#locks = o.locks === undefined ? defaultLocks() : o.locks;
    this.#firstFrame = o.firstFrame ?? (() => new Promise((resolve) => setTimeout(resolve, 0)));
    this.#reload = o.reload ?? (() => location.reload());
    this.#hidden = o.hidden ?? (() => typeof document !== "undefined" && document.hidden);
  }

  get status() {
    return this.#status;
  }
  get account() {
    return this.#account;
  }
  get engine() {
    return this.#engine;
  }
  get offline() {
    return this.#offline;
  }
  get upgradeRequired() {
    return this.#upgradeRequired;
  }

  reload(): void {
    this.#reload();
  }

  async start(): Promise<void> {
    if (this.#started) return;
    this.#started = true;
    this.#events?.addEventListener("storage", (e) => this.#otherTabChanged(e as StorageEvent));
    const pendingSignOut = this.#get(SIGN_OUT_PENDING_KEY);
    if (pendingSignOut !== undefined) {
      // The last sign-out may not have reached the server: end that session before me() (which
      // would find it alive) and before showing anything cached. The status stays `loading`
      // meanwhile, so no sign-in can race the retry.
      if (this.#readCached()) {
        // tp.account still set: the tab closed in the middle of the local part. Finish it.
        const wiped = await this.#wipeData();
        this.#remove(ACCOUNT_KEY);
        if (wiped) this.#remove(OWNER_KEY);
      }
      const epoch = this.#epoch;
      // Under the lock, so it cannot land after another tab's sign-in; by then that tab may have
      // confirmed the sign-out (marker gone: nothing to repeat).
      const r = await this.#withLock(() => this.#retrySignOut());
      if (epoch !== this.#epoch) return;
      this.#offline = r !== undefined && !r.ok && r.error.code === "network";
      this.#status = "signedOut";
      return;
    }
    const cached = this.#readCached();
    if (cached) {
      const owner = this.#get(OWNER_KEY);
      if (owner !== undefined && owner !== cached.userId) {
        // Leftover data of someone else (a failed wipe, or an authLost before another user's
        // sign-in in another tab): delete it before this account's engine ever starts. Local
        // work, so it also works offline; only this rare case waits before deciding.
        const epoch = this.#epoch;
        const wiped = await this.#wipeData();
        if (epoch !== this.#epoch) return;
        this.#enter(cached, wiped ? cached.userId : OWNER_UNKNOWN);
      } else {
        this.#enter(cached); // the owner record is settled by the refresh below
      }
      // Render first: the refresh must not compete with the first paint for the network.
      const epoch = this.#epoch;
      await this.#firstFrame(this.#engine!);
      if (epoch !== this.#epoch) return;
    }
    const epoch = this.#epoch;
    // A stalled network must not leave the app blank: past the cap it counts as offline.
    const r = await callWithTimeout((signal) => this.#auth.me(signal), ME_TIMEOUT_MS);
    if (epoch !== this.#epoch) return; // signed out / switched meanwhile
    if (r.ok) {
      await this.signedIn(r.value);
    } else if (cached) {
      if (r.error.code === "unauthenticated") this.authLost();
      else this.#offline = r.error.code === "network"; // keep working from the local data
    } else {
      this.#offline = r.error.code === "network";
      this.#status = "signedOut";
    }
  }

  async signedIn(me: Me): Promise<void> {
    // A new session replaced the cookie of any unfinished sign-out: retrying it would end this one.
    this.#remove(SIGN_OUT_PENDING_KEY);
    const next: CachedAccount = { userId: me.user.id, workspaceId: me.workspaceId, email: me.user.email, attachments: me.attachments, storageQuota: me.storageQuota, calendars: me.calendars };
    const cur = this.#account;
    const owner = this.#get(OWNER_KEY) ?? this.#readCached()?.userId;
    const foreignData = owner !== undefined && owner !== next.userId;
    if (!foreignData && this.#engine && cur?.userId === next.userId && cur.workspaceId === next.workspaceId) {
      // The same session confirmed again (the background refresh): the engine keeps running.
      this.#account = next;
      this.#offline = false;
      this.#remember(next, next.userId);
      return;
    }
    const epoch = ++this.#epoch;
    await this.#stopEngine();
    // A failed wipe leaves rows of several users: the owner becomes unknown, so the next
    // sign-in (anyone's) and the next start wipe again.
    const wiped = foreignData ? await this.#wipeData() : true;
    if (epoch !== this.#epoch) return;
    this.#enter(next, wiped ? next.userId : OWNER_UNKNOWN);
  }

  signOut(): Promise<void> {
    return this.#leave("this", (signal) => this.#auth.signOut(signal));
  }

  signOutAll(): Promise<void> {
    return this.#leave("all", (signal) => this.#auth.signOutAll(signal));
  }

  authLost(): void {
    // A sign-out in progress ends the session itself (its own API call makes the engine see a 401).
    if (this.#status !== "signedIn" || this.#leaving) return;
    // The deletion's own 4401 usually beats its HTTP answer: success wipes and signs out anyway
    // (the sign-in must not show before the wipe finished); a failure applies this afterwards.
    if (this.#deleting) {
      this.#lostWhileDeleting = true;
      return;
    }
    this.#epoch++;
    void this.#stopEngine();
    // Another tab may have signed in as someone else since: its cache is not ours to clear.
    // OWNER_KEY stays: the local data is still this user's.
    if (this.#readCached()?.userId === this.#account?.userId) this.#remove(ACCOUNT_KEY);
    this.#account = undefined;
    this.#status = "signedOut";
  }

  settled(): Promise<void> {
    return this.#signingOut ?? Promise.resolve();
  }

  async beforeSignIn(o: { leavingPage?: boolean } = {}): Promise<void> {
    // Read before queueing for the lock: this tab's earlier sign-outs requested it first, so they
    // are granted (and settle) before this one; one requested later must not be waited for inside.
    const ownSignOuts = this.settled();
    // Another tab's sign-out (or deletion) holds the lock until its answer landed.
    await this.#withLock(async () => {
      await ownSignOuts;
      const r = await this.#retrySignOut();
      // Known limit: if the server stays unreachable, the old session survives server-side (its
      // cookie is replaced by the new sign-in, so this browser no longer uses it).
      if (r !== undefined && o.leavingPage) this.#remove(SIGN_OUT_PENDING_KEY);
    });
  }

  async refreshMe(): Promise<Result<Me>> {
    const epoch = this.#epoch;
    const r = await callWithTimeout((signal) => this.#auth.me(signal), ME_TIMEOUT_MS);
    // Signed out / switched meanwhile: the answer belongs to an older state. While a sign-out's
    // local part runs (engine already stopped) a `signedIn()` would start a new engine.
    if (epoch !== this.#epoch || this.#status !== "signedIn" || this.#leaving) return r;
    if (r.ok) {
      if (!this.#deleting) await this.signedIn(r.value); // the account is being deleted: nothing to refresh
    } else if (r.error.code === "unauthenticated") this.authLost(); // recorded while deleting
    else this.#offline = r.error.code === "network";
    return r;
  }

  deleteAccount(code: string): Promise<Result<void>> {
    // A second call shares the running one (its recorded loss must not be reset).
    this.#deletion ??= this.#delete(code);
    return this.#deletion;
  }

  async #delete(code: string): Promise<Result<void>> {
    this.#deleting = true;
    this.#lostWhileDeleting = false;
    let r: Result<void> = NETWORK_ERROR;
    try {
      // The answer clears the session cookie: the same cross-tab race as a sign-out's.
      r = await this.#withLock(async () => {
        const answer = await callWithTimeout((signal) => this.#auth.confirmDelete(code, signal), DELETE_TIMEOUT_MS);
        // The server session and data are gone. The teardown runs still holding the lock (this
        // tab holds it, so nothing delays it): a sign-in in another tab must not start before
        // this wipe and key cleanup are done, or they would hit its fresh data. Still
        // `#deleting`, so the 4401 that came first cannot show the sign-in before the wipe finished.
        if (answer.ok) await this.#leaveLocally();
        return answer;
      });
      return r;
    } finally {
      const lost = this.#lostWhileDeleting;
      this.#deleting = false;
      this.#lostWhileDeleting = false;
      this.#deletion = undefined;
      // E.g. the delete committed but its answer was lost to the network (or aborted at 10 s).
      if (!r.ok && lost) this.authLost();
    }
  }

  /**
   * Repeats the unconfirmed sign-out named by `tp.signOutPending` (read now: another tab may have
   * confirmed it meanwhile) with the 5 s cap and drops the marker when the server answered (204,
   * or 401: already gone). `undefined` without a marker. Never rejects. Callers hold the lock.
   */
  async #retrySignOut(): Promise<Result<void> | undefined> {
    const kind = this.#get(SIGN_OUT_PENDING_KEY);
    if (kind === undefined) return undefined;
    const r = await callWithTimeout(
      (signal) => (kind === "all" ? this.#auth.signOutAll(signal) : this.#auth.signOut(signal)),
      SIGN_OUT_API_TIMEOUT_MS,
    );
    if (signOutLanded(r) && this.#get(SIGN_OUT_PENDING_KEY) === kind) this.#remove(SIGN_OUT_PENDING_KEY);
    return r;
  }

  pendingChanges(): number {
    return this.#engine?.pending ?? 0;
  }

  #leave(kind: SignOutKind, callApi: (signal: AbortSignal) => Promise<Result<void>>): Promise<void> {
    if (this.#leaving) return this.#leaving;
    // Persisted before the call: if it never lands (aborted, offline, tab closed), the next
    // start() repeats it. Removed only once the server has answered.
    this.#set(SIGN_OUT_PENDING_KEY, kind);
    // The server call starts now (once the lock is granted) but is not waited for: a stalled
    // network or another tab holding the lock must not keep the local data on screen or on disk.
    // Its answer (or a 5 s timeout) only ends this promise.
    const api = this.#withLock(async () => {
      const r = await callWithTimeout(callApi, SIGN_OUT_API_TIMEOUT_MS);
      // Still under the lock, so a sign-in in another tab sees the confirmed state. A sign-in
      // since then replaced the marker's meaning (signedIn() removed it); only clear our own.
      if (signOutLanded(r) && this.#get(SIGN_OUT_PENDING_KEY) === kind) this.#remove(SIGN_OUT_PENDING_KEY);
    });
    const done = this.#leaveLocally()
      .finally(() => {
        this.#leaving = undefined; // a later session may sign out again while `api` is pending
      })
      .then(() => api);
    this.#leaving = done;
    // settled() covers every sign-out still waiting for its server answer, not just the latest.
    const pending: Promise<void> = Promise.all([this.#signingOut, done]).then(() => {});
    this.#signingOut = pending;
    void pending.finally(() => {
      if (this.#signingOut === pending) this.#signingOut = undefined;
    });
    return done;
  }

  /**
   * Another tab changed `tp.account`: it signed out (removed) or signed in as someone else (and
   * is wiping this user's local data). Stop and show the sign-in; that tab owns the data, so no
   * wipe here and no cache write. The same user re-cached (a refresh) changes nothing.
   */
  #otherTabChanged(e: StorageEvent): void {
    if (e.key !== ACCOUNT_KEY && e.key !== null) return; // null: the whole storage was cleared
    if (this.#status !== "signedIn" || this.#leaving) return;
    if (this.#readCached()?.userId === this.#account?.userId) return;
    if (this.#deleting) {
      // Usually another tab of this user that got the deletion's 4401 first: as in authLost(),
      // and a failed deletion applies it as authLost() (tp.account no longer names this user).
      this.#lostWhileDeleting = true;
      return;
    }
    this.#epoch++;
    void this.#stopEngine();
    this.#account = undefined;
    this.#status = "signedOut";
  }

  /** Runs `work` holding `tp.auth` (exclusive, all tabs); without a lock manager, at once. */
  #withLock<T>(work: () => Promise<T>): Promise<T> {
    return this.#locks ? this.#locks.request(AUTH_LOCK, work) : work();
  }

  async #leaveLocally(): Promise<void> {
    this.#epoch++;
    const userId = this.#account?.userId;
    await this.#stopEngine();
    const wiped = await this.#wipeData();
    this.#account = undefined;
    // Another tab may have signed in as someone else meanwhile: its keys are not ours to clear.
    // (An `unknown` owner stays too: the next sign-in just wipes once more.)
    if (this.#readCached()?.userId === userId) this.#remove(ACCOUNT_KEY);
    if (wiped && this.#get(OWNER_KEY) === userId) this.#remove(OWNER_KEY);
    this.#status = "signedOut";
  }

  /** Show the account and start its engine. */
  #enter(a: CachedAccount, owner?: string): void {
    const engine = this.#newEngine(
      a,
      () => {
        if (this.#engine === engine) this.authLost(); // not from an engine that was already replaced
      },
      () => {
        if (this.#engine !== engine) return;
        // Nobody is looking at a hidden tab: reload now (the engine flushed on hide). Otherwise the notice asks.
        if (this.#hidden()) this.#reload();
        else this.#upgradeRequired = true;
      },
    );
    this.#engine = engine;
    this.#account = a;
    this.#offline = false;
    this.#status = "signedIn";
    this.#remember(a, owner);
    engine.start().catch((e: unknown) => {
      // start() rejects after stop() (a sign-out or switch racing the start, which wins): expected.
      if (this.#engine === engine) console.error("sync engine failed to start", e);
    });
  }

  async #stopEngine(): Promise<void> {
    const engine = this.#engine;
    this.#engine = undefined;
    if (!engine) return;
    try {
      await engine.stop();
    } catch (e) {
      console.error("sync engine did not stop cleanly", e);
    }
  }

  /** Delete the local database. A failure is logged and does not stop the caller; returns whether it worked. */
  async #wipeData(): Promise<boolean> {
    // The cached forecast is the user's place's weather: it goes with the account (weather spec §9).
    try {
      this.#storage?.removeItem(WEATHER_CACHE_KEY);
    } catch (e) {
      console.warn("could not clear the cached forecast", e);
    }
    try {
      await this.#wipe();
      return true;
    } catch (e) {
      console.error("could not delete the local data", e);
      return false;
    }
  }

  #readCached(): CachedAccount | undefined {
    const raw = this.#get(ACCOUNT_KEY);
    if (raw === undefined) return undefined;
    try {
      const v = JSON.parse(raw) as Partial<CachedAccount> | null;
      if (typeof v?.userId === "string" && typeof v.workspaceId === "string" && typeof v.email === "string") {
        // A cache from before M5d has no attachment fields: off, until `me()` answers.
        return { userId: v.userId, workspaceId: v.workspaceId, email: v.email, attachments: v.attachments === true, storageQuota: Number(v.storageQuota) || 0, ...(Array.isArray(v.calendars) && { calendars: v.calendars }) };
      }
    } catch {
      // unreadable: treated as absent
    }
    return undefined;
  }

  /** Cache the account; `owner` (if given) is recorded as whose data the local database holds. */
  #remember(a: CachedAccount, owner?: string): void {
    this.#set(ACCOUNT_KEY, JSON.stringify(a));
    if (owner !== undefined) this.#set(OWNER_KEY, owner);
  }

  // Storage can throw (blocked, quota): the app then just works without the cache.
  #get(key: string): string | undefined {
    try {
      return this.#storage?.getItem(key) ?? undefined;
    } catch {
      return undefined;
    }
  }
  #set(key: string, value: string): void {
    try {
      this.#storage?.setItem(key, value);
    } catch {
      // see #get
    }
  }
  #remove(key: string): void {
    try {
      this.#storage?.removeItem(key);
    } catch {
      // see #get
    }
  }
}

export function createAccount(o: AccountOptions): Account {
  return new AccountController(o);
}
