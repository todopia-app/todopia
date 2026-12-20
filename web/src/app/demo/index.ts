import { mount } from "svelte";
import { atWallTime, deviceZone, localDay, nowInstant } from "../../lib/core/time";
import { createSyncEngine } from "../../lib/sync";
import DemoApp from "./DemoApp.svelte";
import { DEMO_USER_ID, DEMO_WORKSPACE_ID, demoSnapshot } from "./seed";

/** A scene's seed stands at 9:20: the same tasks are done at any hour of the visit. */
const SCENE_MINUTE = 9 * 60 + 20;

/**
 * Mounts the live demo (ADR 0042) into `target`: a fresh demo week around the visitor's today, a local engine
 * started on it (memory only, no network), then the shell. `main.ts` loads this chunk on `/app/demo` only.
 */
export async function mountDemo(target: HTMLElement): Promise<void> {
  const zone = deviceZone();
  // A scene of the landing's Features (`#scene=`): its own chunk changes the seed and then plays in the mounted app.
  const id = new URLSearchParams(location.hash.slice(1)).get("scene");
  const scene = id ? (await import("./scenes")).openScene(id) : undefined;
  const now = scene ? atWallTime(localDay(nowInstant(), zone), SCENE_MINUTE, zone) : nowInstant();
  const snapshot = demoSnapshot({
    today: localDay(now, zone),
    zone,
    now,
    userId: DEMO_USER_ID,
    workspaceId: DEMO_WORKSPACE_ID,
  });
  scene?.seed(snapshot);
  const engine = createSyncEngine({ workspaceId: DEMO_WORKSPACE_ID, baseUrl: "", local: { snapshot } });
  await engine.start();
  mount(DemoApp, { target, props: { engine, scene } });
  scene?.begin(engine);
}
