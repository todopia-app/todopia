import { defineConfig } from "vitest/config";
import { svelte } from "@sveltejs/vite-plugin-svelte";

// End-to-end sync tests: real SyncEngines (Node, fake-indexeddb) against the real Go server and
// Postgres. Same client-transform environment as the unit suite so the store's runes are real.
// Run with `pnpm test:sync`; `pnpm test` does not include these (see vitest.config.ts).
export default defineConfig({
  plugins: [svelte()],
  resolve: { conditions: ["browser"] },
  test: {
    name: "sync-e2e",
    environment: "./test/vitest-client-env.ts",
    setupFiles: ["./test/setup-temporal.ts", "./test/setup-indexeddb.ts"],
    include: ["test/sync-e2e/**/*.test.ts"],
    globalSetup: ["./test/sync-e2e/global-setup.ts"],
    fileParallelism: false,
    testTimeout: 180_000,
    hookTimeout: 300_000,
    teardownTimeout: 60_000,
  },
});
