// Vitest setup (browser projects): the menu is a lazy chunk in the app (`widgets/command-menu-chunk`, preloaded at idle), so
// a menu opens in the flush of its click once it has landed. The suites run past that point, as the app does;
// `command-menu-chunk.test.ts` starts from a fresh module graph and sees the unloaded state.
// In a hook, not at import: the chunk reaches `model/`, and a file's `vi.mock` of a module there must come first.
import { beforeAll } from "vitest";

beforeAll(async () => {
  const { loadCommandMenu } = await import("../src/lib/widgets/command-menu-chunk");
  await loadCommandMenu();
});
