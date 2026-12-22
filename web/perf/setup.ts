import { startServerHarness } from "../test/server-harness";
import { AUTH_ORIGIN, AUTH_PORT, DATABASE_URL_ENV, WORKER_BIN_ENV } from "../e2e-auth/stack";
import { serve } from "./serve.mjs";

/** The stack of `make perf`: one Go server (built from the change) and both builds of the app on the auth suite's origin. */
export default async function setup(): Promise<() => Promise<void>> {
  const { TP_PERF_BASE: base, TP_PERF_CHANGE: change } = process.env;
  if (!base || !change) throw new Error("run it as `make perf`");
  // Weather is off until a user asks; the dead address makes sure that nothing here reaches MET Norway.
  const server = await startServerHarness({ name: "perf", publicOrigin: AUTH_ORIGIN, env: { TP_METNO_BASE_URL: "http://127.0.0.1:9" } });
  try {
    const stop = await serve({ port: AUTH_PORT, dists: { base, change }, api: server.baseUrl });
    process.env[WORKER_BIN_ENV] = server.workerBin;
    process.env[DATABASE_URL_ENV] = server.databaseUrl;
    return async () => {
      await stop();
      await server.stop();
    };
  } catch (e) {
    await server.stop();
    throw e;
  }
}
