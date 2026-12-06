import type { TestProject } from "vitest/node";
import { startServerHarness } from "../server-harness";

// Global setup for the end-to-end sync tests: the real Go server and Postgres from
// `test/server-harness.ts`. The tests get the pieces through `inject("syncE2E")`. The cover proxy gets a dummy
// key and an unroutable base (port 9, discard): no test here can reach Unsplash (task cover R9).

export interface SyncE2E {
  baseUrl: string;
  /** Absolute path of the built worker binary (for `dev-session`). */
  workerBin: string;
  databaseUrl: string;
}

declare module "vitest" {
  export interface ProvidedContext {
    syncE2E: SyncE2E;
  }
}

export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  const h = await startServerHarness({
    name: "sync-e2e",
    publicOrigin: "http://localhost",
    env: { TP_UNSPLASH_ACCESS_KEY: "sync-e2e-dummy-key", TP_UNSPLASH_API_BASE: "http://127.0.0.1:9" },
  });
  project.provide("syncE2E", { baseUrl: h.baseUrl, workerBin: h.workerBin, databaseUrl: h.databaseUrl } satisfies SyncE2E);
  return h.stop;
}
