/** What the engine knows each frame to decide whether to stop drawing. */
export interface IdleState {
  now: number;
  /** The last pointer move, press, play or theme change (ms, `performance.now()`). */
  lastActivity: number;
  /** No spring, spin or expression is moving. */
  settled: boolean;
  /** Stop after this long still; undefined never stops (the landing). */
  idleStopMs: number | undefined;
}

/** True when the loop may stop: everything settled and nothing happened for `idleStopMs` (app mascot spec). */
export function isIdle(s: IdleState): boolean {
  return s.idleStopMs !== undefined && s.settled && s.now - s.lastActivity >= s.idleStopMs;
}
