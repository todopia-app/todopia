/** Time that ran between starts and stops. It counts by the clock, so a sleeping phone does not lose minutes. */
export interface Stopwatch {
  /** When it was started last, ms; null while it is paused. */
  startedAt: number | null;
  /** What ran before that, ms. */
  before: number;
}

export const start = (watch: Stopwatch, now: number): Stopwatch => (watch.startedAt === null ? { ...watch, startedAt: now } : watch);

export const pause = (watch: Stopwatch, now: number): Stopwatch => ({ startedAt: null, before: elapsed(watch, now) });

export const elapsed = (watch: Stopwatch, now: number): number =>
  watch.before + (watch.startedAt === null ? 0 : Math.max(0, now - watch.startedAt));

/** `4:05` */
export function countdown(ms: number): string {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}
