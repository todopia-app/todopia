import { Session, type Profiler } from "node:inspector";

const session = new Session();
session.connect();

/** One inspector call; on the same thread it answers before `post` returns. */
function ask<T>(method: string, params?: object): T {
  let answer: T | undefined;
  session.post(method, params, (error: Error | null, result?: object) => {
    if (error) throw error;
    answer = result as T;
  });
  return answer as T;
}

// From here on V8 counts, for as long as the test file runs: only functions compiled while it counts are counted whole.
ask("Profiler.enable");
ask("Profiler.startPreciseCoverage", { callCount: true, detailed: true });

/**
 * How much of the app's own code `run` executed: every function call and every pass through a branch or a loop's body in
 * `web/src`, as V8 counts them (precise coverage). The number is the same on every machine and in every run (V8 counts
 * a function it has optimized about 1% lower, so compare with a margin), so a test holds it where a time would depend on the laptop's heat (ADR 0091): a memo that no longer holds, a pass over every task
 * where one changed or a sort inside a loop multiplies it. `run` is synchronous. Not seen: the work inside a built-in
 * (`includes` over a long array) and in libraries; `make perf` times those.
 *
 * Import this module before the modules it counts.
 */
export function jsWork(run: () => void): number {
  take();
  run();
  return take();
}

/** `jsWork` of something that answers later: everything of `web/src` that ran until its promise settled. */
export async function jsWorkAsync(run: () => Promise<unknown>): Promise<number> {
  take();
  await run();
  return take();
}

/** The counts since the last call, which starts them again. */
function take(): number {
  const { result } = ask<Profiler.TakePreciseCoverageReturnType>("Profiler.takePreciseCoverage");
  let n = 0;
  for (const script of result) {
    if (!script.url.includes("/web/src/") || script.url.includes(".test.")) continue;
    for (const f of script.functions) for (const r of f.ranges) n += r.count;
  }
  return n;
}
