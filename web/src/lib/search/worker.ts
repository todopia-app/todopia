import { createIndexCore } from "./index-core";
import type { FromWorker, ToWorker } from "./protocol";
import { serve } from "./serve";

// The task index's worker (spec M4a §7.2): a thin message shell over `index-core` (via `serve`).
// Loaded only through `client.ts`'s `new Worker(new URL("./worker.ts", import.meta.url))`, so
// MiniSearch lives in its own chunk (`assets/search-*.js`, vite.config.ts) and not in the shell.
const handle = serve(createIndexCore(), (m: FromWorker) => self.postMessage(m));
self.onmessage = (e: MessageEvent<ToWorker>) => handle(e.data);
