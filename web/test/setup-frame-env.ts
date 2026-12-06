import { beforeEach } from "vitest";
import { idleVerdict, sampleIdleFrames } from "./frame-env";

// The `browser-budget` project: a failed test samples the idle page's frames for a second and prints whether the
// machine kept every vsync (`frame-env.ts`), so a miss caused by the machine's load reads as such.
beforeEach((ctx) => {
  ctx.onTestFailed(async () => {
    console.warn(`[frame env] ${idleVerdict(await sampleIdleFrames(1000))}`);
  });
});
