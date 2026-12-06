import { mount } from "svelte";
import { deviceZone, localDay, nowInstant } from "../../lib/core/time";
import { createSyncEngine } from "../../lib/sync";
import DemoApp from "./DemoApp.svelte";
import { DEMO_USER_ID, DEMO_WORKSPACE_ID, demoSnapshot } from "./seed";

/**
 * Mounts the live demo (ADR 0042) into `target`: a fresh demo week around the visitor's today, a local engine
 * started on it (memory only, no network), then the shell. `main.ts` loads this chunk on `/app/demo` only.
 */
export async function mountDemo(target: HTMLElement): Promise<void> {
  const zone = deviceZone();
  const now = nowInstant();
  const snapshot = demoSnapshot({
    today: localDay(now, zone),
    zone,
    now,
    userId: DEMO_USER_ID,
    workspaceId: DEMO_WORKSPACE_ID,
  });
  const engine = createSyncEngine({ workspaceId: DEMO_WORKSPACE_ID, baseUrl: "", local: { snapshot } });
  await engine.start();
  mount(DemoApp, { target, props: { engine } });
}
