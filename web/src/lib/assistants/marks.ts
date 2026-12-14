// The assistants' marks (AI assistants spec §1.1, §6): a neutral initial-letter tile for each, not the vendors' logos.
// A brand's logo is its trademark, its usage rules differ per vendor and cannot be checked offline, and nothing may be
// fetched from a remote address; a tile in the app's own colours is correct everywhere. A vendor whose guidelines
// allow a plain mark next to its name can replace its entry with a `path` (24 × 24 viewBox) later.
import type { AssistantKey } from "./catalog";

export interface Mark {
  /** One or two characters drawn in the tile. */
  initial: string;
}

export const MARKS: Record<AssistantKey, Mark> = {
  claude: { initial: "Cl" },
  chatgpt: { initial: "Gp" },
  gemini: { initial: "Ge" },
  "claude-code": { initial: "CC" },
  codex: { initial: "Cx" },
  "gemini-cli": { initial: "GC" },
  antigravity: { initial: "Ag" },
  cursor: { initial: "Cu" },
  vscode: { initial: "VS" },
  other: { initial: "+" },
};
