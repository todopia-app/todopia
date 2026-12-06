// Vitest setup: UUIDv5 is a lazy chunk in the app (`core/uuid5-chunk`, `app` preloads it at idle), so a command that links a
// tag is synchronous once it has landed. The suites run past that point, as the app does; `uuid5-chunk.test.ts` and the
// runner's not-yet-loaded test start from a fresh module graph (`vi.resetModules`) and see the unloaded state.
import { loadUuid5 } from "../src/lib/core/uuid5-chunk";

await loadUuid5();
