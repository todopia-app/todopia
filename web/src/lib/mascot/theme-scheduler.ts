export interface PreloadEnv {
  swatchesVisible: boolean;
  saveData: boolean;
  effectiveType?: string;
}

interface NetworkInformationLike {
  saveData?: boolean;
  effectiveType?: string;
}

interface SchedulerLike {
  postTask?<T>(
    callback: () => T | Promise<T>,
    options?: { priority?: "user-blocking" | "user-visible" | "background"; signal?: AbortSignal },
  ): Promise<T>;
  yield?(): Promise<void>;
}

const SLOW_NETWORK_TYPES = new Set(["slow-2g", "2g", "3g"]);

/**
 * Reads viewport + Network Information state to decide whether background preloading of the
 * 13 non-default 3D mascot theme chunks is worthwhile.
 *
 * Skips when:
 * - `.swatches` is hidden (mobile/tablet `<= 900px` where visitors cannot switch landing themes)
 * - Data Saver (`navigator.connection.saveData`) is enabled
 * - Effective connection is slow (`slow-2g`, `2g`, `3g`)
 */
export function readPreloadEnv(): PreloadEnv {
  const swatchesVisible = typeof window !== "undefined" ? !window.matchMedia("(max-width: 900px)").matches : false;
  const conn =
    typeof navigator !== "undefined"
      ? ((navigator as Navigator & { connection?: NetworkInformationLike }).connection ?? undefined)
      : undefined;
  return {
    swatchesVisible,
    saveData: Boolean(conn?.saveData),
    effectiveType: conn?.effectiveType,
  };
}

export function shouldBackgroundPreloadThemes(env: PreloadEnv = readPreloadEnv()): boolean {
  if (!env.swatchesVisible) return false;
  if (env.saveData) return false;
  if (env.effectiveType && SLOW_NETWORK_TYPES.has(env.effectiveType)) return false;
  return true;
}

function getScheduler(): SchedulerLike | undefined {
  return (globalThis as typeof globalThis & { scheduler?: SchedulerLike }).scheduler;
}

/** Yields control to the main thread so pending user input and animation frames run first. */
export async function yieldToMain(): Promise<void> {
  const sched = getScheduler();
  if (sched && typeof sched.yield === "function") {
    await sched.yield();
    return;
  }
  await new Promise<void>((resolve) => {
    globalThis.setTimeout(resolve, 0);
  });
}

/**
 * Runs a single low-priority background step via `scheduler.postTask(..., { priority: "background" })`
 * when available, degrading gracefully to `requestIdleCallback` / `setTimeout` in Safari.
 */
export function scheduleBackgroundTask<T>(fn: () => T | Promise<T>, signal: AbortSignal): Promise<T | undefined> {
  if (signal.aborted) return Promise.resolve(undefined);

  const sched = getScheduler();
  if (sched && typeof sched.postTask === "function") {
    return sched.postTask(fn, { priority: "background", signal }).catch((err: unknown) => {
      if (signal.aborted || (err instanceof Error && err.name === "AbortError")) {
        return undefined;
      }
      throw err;
    });
  }

  return new Promise<T | undefined>((resolve, reject) => {
    let settled = false;
    let idleId: number | null = null;
    let timerId: ReturnType<typeof setTimeout> | null = null;

    const cleanup = () => {
      signal.removeEventListener("abort", onAbort);
      if (idleId !== null && typeof globalThis.cancelIdleCallback === "function") {
        globalThis.cancelIdleCallback(idleId);
        idleId = null;
      }
      if (timerId !== null) {
        globalThis.clearTimeout(timerId);
        timerId = null;
      }
    };

    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(undefined);
    };

    const run = () => {
      if (settled) return;
      settled = true;
      cleanup();
      if (signal.aborted) {
        resolve(undefined);
        return;
      }
      Promise.resolve().then(fn).then(resolve, reject);
    };

    signal.addEventListener("abort", onAbort, { once: true });
    if (typeof globalThis.requestIdleCallback === "function") {
      idleId = globalThis.requestIdleCallback(run, { timeout: 2000 });
    } else {
      timerId = globalThis.setTimeout(run, 0);
    }
  });
}

function waitAbortable(ms: number, signal: AbortSignal): Promise<boolean> {
  if (signal.aborted) return Promise.resolve(false);
  if (ms <= 0) return Promise.resolve(true);
  return new Promise<boolean>((resolve) => {
    const onAbort = () => {
      globalThis.clearTimeout(timer);
      resolve(false);
    };
    const timer = globalThis.setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve(true);
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

function waitUntilDocumentVisible(signal: AbortSignal): Promise<boolean> {
  if (signal.aborted) return Promise.resolve(false);
  if (typeof document === "undefined" || !document.hidden) return Promise.resolve(true);
  return new Promise<boolean>((resolve) => {
    const finish = (visible: boolean) => {
      document.removeEventListener("visibilitychange", onVis);
      signal.removeEventListener("abort", onAbort);
      resolve(visible);
    };
    const onVis = () => {
      if (!document.hidden) finish(true);
    };
    const onAbort = () => finish(false);
    document.addEventListener("visibilitychange", onVis);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

export interface BackgroundPreloadOptions {
  themeIds: readonly string[];
  isLoaded: (themeId: string) => boolean;
  loadTheme: (themeId: string) => Promise<unknown>;
  signal: AbortSignal;
  batchSize?: number;
  initialDelayMs?: number;
  delayBetweenMs?: number;
  waitUntilVisible?: (signal: AbortSignal) => Promise<boolean>;
  scheduleTask?: <T>(fn: () => T | Promise<T>, signal: AbortSignal) => Promise<T | undefined>;
  yieldMain?: () => Promise<void>;
  wait?: (ms: number, signal: AbortSignal) => Promise<boolean>;
}

/**
 * Warms the browser module cache for lazy mascot themes in small background-priority batches
 * without instantiating any Three.js plugins or GPU resources.
 */
export async function preloadThemesInBackground(options: BackgroundPreloadOptions): Promise<void> {
  const {
    themeIds,
    isLoaded,
    loadTheme,
    signal,
    batchSize = 3,
    initialDelayMs = 500,
    delayBetweenMs = 80,
    waitUntilVisible = waitUntilDocumentVisible,
    scheduleTask = scheduleBackgroundTask,
    yieldMain = yieldToMain,
    wait = waitAbortable,
  } = options;

  if (initialDelayMs > 0) {
    const ok = await wait(initialDelayMs, signal);
    if (!ok) return;
  }

  const size = Math.max(1, batchSize);
  let index = 0;
  while (index < themeIds.length) {
    if (signal.aborted) return;

    const batch: string[] = [];
    while (index < themeIds.length && batch.length < size) {
      const id = themeIds[index++]!;
      if (!isLoaded(id)) batch.push(id);
    }
    if (batch.length === 0) break;

    const visible = await waitUntilVisible(signal);
    if (!visible || signal.aborted) return;

    await scheduleTask(async () => {
      if (signal.aborted) return;
      await Promise.all(
        batch.map(async (themeId) => {
          if (signal.aborted || isLoaded(themeId)) return;
          try {
            await loadTheme(themeId);
          } catch {
            // Ignore transient background fetch failures; clicking the swatch will retry.
          }
        }),
      );
    }, signal);

    if (signal.aborted) return;
    await yieldMain();

    if (index < themeIds.length && delayBetweenMs > 0) {
      const ok = await wait(delayBetweenMs, signal);
      if (!ok) return;
    }
  }
}
