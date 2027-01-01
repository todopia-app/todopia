import { accessOf, type Access, type SyncEngine } from "../sync";

// The account's access, reactive (billing spec §5.4, ADR 0064): `accessOf` of the workspace's entitlement row at a
// clock that a timer moves at the next moment the answer changes — the end of access, or the next whole day of a
// trial's countdown — so the trial's last second locks without a reload and the chip's days stay right in a tab
// left open. The engine holds one workspace, so its rows are the account's (one per account).

const DAY_MS = 86_400_000;
/** setTimeout's longest delay; a later moment is reached in steps. */
const MAX_DELAY_MS = 2 ** 31 - 1;

/** The next moment `accessOf` answers differently with the same row, or null when none comes. */
function nextChange(a: Access, clock: number): number | null {
  // An account with Chill: its access never ends, its full version does (ADR 0110).
  if (a.fullUntilMs !== null && a.fullUntilMs > clock) return a.fullUntilMs;
  if (a.accessUntilMs === null || a.accessUntilMs <= clock) return null;
  return a.trialDaysLeft !== null ? a.accessUntilMs - (a.trialDaysLeft - 1) * DAY_MS : a.accessUntilMs;
}

/** `dispose()` clears the timer; `current` still answers after it (at the last clock), arming nothing. */
export function createAccess(engine: Pick<SyncEngine, "entitlements">, now: () => number = Date.now): { readonly current: Access; dispose(): void } {
  let clock = $state(now());
  let armedAt: number | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;

  function arm(at: number | null): void {
    if (disposed || at === armedAt) return;
    clearTimeout(timer);
    armedAt = at;
    if (at === null) return;
    timer = setTimeout(
      () => {
        armedAt = null;
        clock = now(); // readers re-run; the next read arms the next moment
      },
      Math.min(Math.max(0, at - now()), MAX_DELAY_MS),
    );
  }

  return {
    get current() {
      const a = accessOf(engine.entitlements()[0], clock);
      arm(nextChange(a, clock));
      return a;
    },
    dispose() {
      disposed = true;
      clearTimeout(timer);
      armedAt = null;
    },
  };
}
