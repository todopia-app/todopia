import type { Environment } from "vitest/environments";

// Node globals, but modules are transformed for the Vite "client" environment so the Svelte
// plugin emits client-side runes (`$state` proxies, reactive SvelteMap) instead of SSR no-ops.
export default <Environment>{
  name: "node-client",
  viteEnvironment: "client",
  setup() {
    return { teardown() {} };
  },
};
