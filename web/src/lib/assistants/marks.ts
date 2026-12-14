// The assistants' marks (AI assistants spec §1.1, §6): each assistant's own logo, so a person finds theirs at a glance
// (the owner's call, 2026-12-14). The files are in ./marks, one per key: the Claude, Claude Code, Gemini, Gemini CLI,
// Codex, Antigravity, ChatGPT (OpenAI) and Cursor marks from the open icon set @lobehub/icons (MIT) 1.107.0, the VS Code
// mark as Visual Studio Code ships it (out/media/code-icon.svg). Each is a trademark of its owner, shown only to name
// the assistant it belongs to. A `mono` mark is a one-colour glyph drawn in the text colour, so it reads on every
// theme; the others keep their colours. "Other" has no logo: its tile shows `initial`.
import type { AssistantKey } from "./catalog";

export interface Mark {
  /** The logo's file in ./marks, without ".svg"; none for "Other". */
  icon?: string;
  /** A one-colour logo, drawn in the text colour. */
  mono?: boolean;
  /** What the tile shows without a logo. */
  initial: string;
}

export const MARKS: Record<AssistantKey, Mark> = {
  claude: { icon: "claude", initial: "Cl" },
  chatgpt: { icon: "chatgpt", mono: true, initial: "Gp" },
  gemini: { icon: "gemini", initial: "Ge" },
  "claude-code": { icon: "claude-code", initial: "CC" },
  codex: { icon: "codex", initial: "Cx" },
  "gemini-cli": { icon: "gemini-cli", initial: "GC" },
  antigravity: { icon: "antigravity", initial: "Ag" },
  cursor: { icon: "cursor", mono: true, initial: "Cu" },
  vscode: { icon: "vscode", initial: "VS" },
  other: { initial: "+" },
};
