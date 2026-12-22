import { defineConfig } from "@playwright/test";
import { AUTH_ORIGIN } from "../e2e-auth/stack";

// `make perf` (run.mjs) only. One worker: measurements never share the machine with each other. `channel: "chromium"` is
// the full browser in its new headless mode, which draws on the GPU; the default headless shell draws in software.
export default defineConfig({
  testDir: ".",
  testMatch: /scenarios\.ts$/,
  globalSetup: "./setup.ts",
  outputDir: "../test-results/perf",
  workers: 1,
  // What differs is measured twice: a branch that moves every scenario takes six minutes, one that moves none under three.
  timeout: 480_000,
  reporter: "line",
  use: { browserName: "chromium", channel: "chromium", baseURL: AUTH_ORIGIN },
});
