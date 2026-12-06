import type { test as base } from "@playwright/test";
import { idleVerdict, sampleIdleFrames } from "../test/frame-env";

/**
 * A failed budget test of the calling spec samples an idle page's frames for a second in a fresh context and
 * reports whether the machine kept every vsync (`test/frame-env.ts`): printed and in the test's annotations, so a
 * miss caused by the machine's load (another process, a hidden window, low power) reads as such. Call once at the
 * top of every `*-budget.spec.ts`.
 */
export function reportFrameEnv(test: typeof base): void {
  test.afterEach(async ({ browser }, info) => {
    if (info.status === info.expectedStatus) return;
    const context = await browser.newContext();
    try {
      const page = await context.newPage();
      const verdict = idleVerdict(await page.evaluate(sampleIdleFrames, 1000));
      info.annotations.push({ type: "frame env", description: verdict });
      console.warn(`[frame env] ${verdict}`);
    } finally {
      await context.close();
    }
  });
}
