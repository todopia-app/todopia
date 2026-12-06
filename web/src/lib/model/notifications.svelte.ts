// The notifications controller (M5c §6.1, §7.2, A15, A23, A24, A35, A36, A40, R16): whether this
// browser notifies the signed-in user, and the effects that turn it on and off. This file is the shell
// part: the reactive state, `canPrompt`, the permission watch and the marker's read. The effects
// (`notifications-effects.ts`: enable, disable, refresh, forget, the zone check, the marker's writes)
// with the browser APIs and the HTTP client (`lib/push`) are one lazy chunk, `push` (Task 10's shell
// ruling); `listen` loads it at once when on, so the zone check runs synchronously from then on.
import type { Effects, EffectsCore, NotifyError, PushEnv, PushOutcome } from "./notifications-effects";

export type { NotifyError, PushEnv, PushOutcome };
export type PushState = "unsupported" | "unavailable" | "denied" | "off" | "on";

export interface Notifications {
  readonly state: PushState;
  /** `off` with the permission still "default": a first reminder may prompt (O8, A23). */
  readonly canPrompt: boolean;
  /** Asks the permission before its first await (call it inside the click's gesture), then subscribes and registers. */
  enable(): Promise<PushOutcome>;
  /** Unsubscribes, DELETEs the server's row, unregisters the worker and drops the marker (A35). */
  disable(): Promise<PushOutcome>;
  /** State `on` only: re-registers the worker and the subscription (A36), then `syncZone`. */
  refresh(): Promise<void>;
  /** Re-reads the permission; state `on` → attaches the click listener `listen` was given if not yet (also done by the marker's `storage` watch) and, with a stored zone other than the device's, `writeZone`. No API request; the first call may fetch the push chunk. */
  syncZone(): void;
  /** Account deletion: unsubscribes, unregisters, drops the marker; no server call (A35). */
  forget(): Promise<void>;
  /** The notification clicks of an open app window (A21): attached once the push chunk is loaded, which it loads when `on`. */
  listen(onOpen: (t: { id: string; occurrence?: string }) => void): void;
  /** `Shell` unmounts (a sign-out): the click listener, the permission watch and the marker watch are detached; effects already running finish. */
  dispose(): void;
}

export interface NotificationsOptions {
  userId(): string | undefined;
  /** The settings row's timezone; undefined while the row is absent. */
  storedZone(): string | undefined;
  /** The app runs `settings.timeZone`. */
  writeZone(zone: string): void;
  load?: () => Promise<typeof import("../push")>;
  /** undefined = `localStorage` (guarded), null = none. */
  storage?: Storage | null;
  env?: PushEnv;
  /** Defaults to `core/time` `deviceZone`. */
  zone?: () => string;
}

/** The per-device marker `{userId}`: this browser notifies that user (A15, A40). */
const MARKER = "tp.push"; // written by `notifications-effects.ts` under the same name

const fail = (error: NotifyError): PushOutcome => ({ ok: false, error });

function defaultStorage(): Storage | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined; // blocked storage throws on access
  }
}

class NotificationsController implements Notifications, EffectsCore {
  readonly env: PushEnv;
  readonly options: NotificationsOptions;
  readonly storage: Storage | undefined;
  readonly #supported: boolean;
  permission = $state<NotificationPermission>("default");
  unavailable = $state(false);
  /** The user the per-device marker `tp.push` names (A15, A40). */
  marker = $state<string | undefined>(undefined);
  markerOnlyHere = false;
  onOpen: ((t: { id: string; occurrence?: string }) => void) | undefined;
  /** Effects run one at a time, so a disable never interleaves with an enable or a refresh. */
  #queue: Promise<unknown> = Promise.resolve();
  #fx: Effects | undefined;
  #fxLoad: Promise<Effects | undefined> | undefined;
  #disposed = false;
  #unwatch: (() => void) | undefined;
  #unwatchMarker: (() => void) | undefined;

  constructor(o: NotificationsOptions) {
    this.options = o;
    const e = (this.env = o.env ?? (globalThis as unknown as PushEnv));
    this.storage = o.storage === null ? undefined : (o.storage ?? defaultStorage());
    this.#supported = e.Notification !== undefined && e.PushManager !== undefined && e.navigator?.serviceWorker !== undefined;
    this.reread();
    if (this.#supported) {
      this.#watchPermission();
      this.#watchMarker();
    }
  }

  get state(): PushState {
    if (!this.#supported) return "unsupported";
    if (this.unavailable) return "unavailable";
    if (this.permission === "denied") return "denied";
    const user = this.options.userId();
    return this.permission === "granted" && user !== undefined && this.marker === user ? "on" : "off";
  }

  get canPrompt(): boolean {
    return this.state === "off" && this.permission === "default";
  }

  enable(): Promise<PushOutcome> {
    const N = this.env.Notification;
    if (!this.#supported || !N) return Promise.resolve(fail("push_unsupported"));
    if (this.unavailable) return Promise.resolve(fail("push_disabled"));
    // Synchronously, inside the caller's click: the browser shows the prompt only for a user gesture.
    let asked: Promise<NotificationPermission>;
    try {
      asked = N.requestPermission();
    } catch {
      asked = Promise.resolve(N.permission);
    }
    return this.#withEffects((fx) => fx.enable(asked));
  }

  disable(): Promise<PushOutcome> {
    return this.#withEffects((fx) => fx.disable());
  }

  refresh(): Promise<void> {
    return this.#serial(async () => {
      this.reread();
      if (this.state === "on") await (await this.#effects())?.refresh();
    });
  }

  syncZone(): void {
    this.reread();
    if (this.state !== "on") return;
    this.#attachWhenOn(); // a backstop for the marker watch (a browser without `storage` events)
    if (this.#fx) this.#fx.syncZone();
    else void this.#effects().then((fx) => fx?.syncZone());
  }

  forget(): Promise<void> {
    return this.#serial(async () => void (await (await this.#effects())?.forget()));
  }

  dispose(): void {
    this.#disposed = true;
    this.onOpen = undefined;
    this.#unwatch?.();
    this.#unwatchMarker?.();
    this.#fx?.dispose();
  }

  listen(onOpen: (t: { id: string; occurrence?: string }) => void): void {
    if (this.#disposed) return;
    this.onOpen = onOpen;
    if (this.#fx) this.#fx.listen();
    else if (this.state === "on") void this.#effects().then((fx) => fx?.listen());
  }

  /** The permission and the marker as they are now (another tab, or the browser's site settings, may have changed them). */
  reread(): void {
    this.permission = this.env.Notification?.permission ?? "default";
    // Without storage, or after a write it refused, the page's own marker stands.
    if (this.storage && !this.markerOnlyHere) {
      let user: unknown;
      try {
        user = (JSON.parse(this.storage.getItem(MARKER) ?? "null") as { userId?: unknown } | null)?.userId;
      } catch {
        // unreadable: no marker
      }
      this.marker = typeof user === "string" && user !== "" ? user : undefined;
    }
  }

  #serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.#queue.then(fn, fn);
    this.#queue = run.catch(() => {});
    return run;
  }

  /** The lazy effects, one instance however many callers wait for it; undefined when the chunk did not load (offline): the next call retries. */
  #effects(): Promise<Effects | undefined> {
    this.#fxLoad ??= import("./notifications-effects").then(
      (m) => {
        this.#fx = m.createEffects(this);
        if (this.#disposed) this.#fx.dispose();
        return this.#fx;
      },
      () => (this.#fxLoad = undefined),
    );
    return this.#fxLoad;
  }

  #withEffects(fn: (fx: Effects) => Promise<PushOutcome>): Promise<PushOutcome> {
    return this.#serial(async () => {
      const fx = await this.#effects();
      return fx ? fn(fx) : fail("network");
    });
  }

  /**
   * State `on` and a listener given: attaches it (`listen` found the state `off` in a tab opened before
   * notifications were turned on in another one; the effects load the push client when not attached yet).
   */
  #attachWhenOn(): void {
    if (this.state !== "on" || !this.onOpen) return;
    if (this.#fx) this.#fx.listen();
    else void this.#effects().then((fx) => fx?.listen());
  }

  /**
   * Another tab of this browser writes the marker as the last step of `enable` (or removes it): the
   * `storage` event re-reads it at once, so this tab's click listener is attached before any
   * notification exists, also while this tab stays visible (no `visibilitychange`, whole-branch review).
   */
  #watchMarker(): void {
    const e = this.env;
    if (!this.storage || !e.addEventListener || !e.removeEventListener) return;
    const changed = (ev: { readonly key: string | null }) => {
      if (ev.key !== MARKER && ev.key !== null) return; // null: the whole storage was cleared
      this.reread();
      this.#attachWhenOn();
    };
    e.addEventListener("storage", changed);
    this.#unwatchMarker = () => e.removeEventListener?.("storage", changed);
  }

  #watchPermission(): void {
    const permissions = this.env.navigator?.permissions;
    if (!permissions) return;
    try {
      permissions.query({ name: "notifications" }).then(
        // A PermissionStatus with a `change` listener is never collected (Permissions §garbage collection) until `dispose` removes it.
        (status) => {
          if (this.#disposed) return;
          const changed = () => this.reread();
          status.addEventListener("change", changed);
          this.#unwatch = () => status.removeEventListener("change", changed);
        },
        () => {},
      );
    } catch {
      // a browser that does not know the name throws: the re-reads in refresh / enable / syncZone remain
    }
  }
}

/** The controller behind `ctx.notifications` (`Shell` creates it). */
export function createNotifications(o: NotificationsOptions): Notifications {
  return new NotificationsController(o);
}
