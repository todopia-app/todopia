// Vitest setup: Node 24 has no Temporal (Chromium, Firefox and Playwright's WebKit ship it). Installs the polyfill only where it is
// missing, as `src/app/main.ts` does, so core/time runs the same code everywhere.
if (!("Temporal" in globalThis)) await import("temporal-polyfill/global");
export {};
