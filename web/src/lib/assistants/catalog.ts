// The assistants' catalogue (AI assistants spec §1.1, §6): the names, steps, one-click links and agent message that
// Settings and the public /ai page both show. It imports nothing and uses only erasable TypeScript (types, no enums,
// namespaces or parameter properties): the /ai generator imports it under Node's type stripping (ruling R3).
//
// Prose (`steps`, `agentMessage`) never says MCP, OAuth, token, endpoint, server, JSON or transport; the address URL
// itself, and a terminal `command`, are exempt (ruling R43). Each entry's steps were written from the vendor's own
// help page on 2026-12-14 (the URLs are in AGENTS.md).

export type AssistantKey = "claude" | "chatgpt" | "gemini" | "claude-code" | "codex" | "gemini-cli" | "antigravity" | "cursor" | "vscode" | "other";

export type CatalogEntry = {
  key: AssistantKey;
  name: string;
  /** A chat assistant (steps in its settings) or a coding agent (a command or a link, and a message to paste). */
  kind: "chat" | "agent";
  steps: string[];
  /** The terminal command(s) for a coding agent, one per line, shown as code. */
  command?: string;
  oneClick?: { label: string; href: string };
  /** The message a person pastes into a coding agent, which then connects todopia itself. */
  agentMessage?: string;
};

/** The address of todopia's assistant connection on an origin. */
export function address(origin: string): string {
  return `${origin}/mcp`;
}

const NAME = "todopia";

export function catalog(origin: string): CatalogEntry[] {
  const url = address(origin);
  const allow = "Sign in to todopia in the browser and press Allow.";
  const message = `Please connect todopia for me. Its address is ${url}. Add it as a remote connection, and when it asks, sign in through the browser (I will press Allow). Then show me today's plan from todopia to prove it works.`;
  const cursor = `cursor://anysphere.cursor-deeplink/mcp/install?name=${NAME}&config=${encodeURIComponent(btoa(JSON.stringify({ url })))}`;
  const vscode = `vscode:mcp/install?${encodeURIComponent(JSON.stringify({ name: NAME, type: "http", url }))}`;
  return [
    {
      key: "claude",
      name: "Claude",
      kind: "chat",
      steps: [
        "Open Customize, then Connectors, press Add, and choose Add custom connector.",
        `Paste ${url} as the address and press Continue, then Add.`,
        `${allow} On a team plan, an owner adds it first, in Organization settings.`,
      ],
    },
    {
      key: "chatgpt",
      name: "ChatGPT",
      kind: "chat",
      steps: [
        "Open Plugins in ChatGPT on the web, on a paid plan. On a workspace plan, an admin may need to allow it.",
        `Press the plus button, choose the option to add a custom connection, and paste ${url} as its address.`,
        `Choose browser sign-in. ${allow}`,
      ],
    },
    {
      key: "gemini",
      name: "Gemini",
      kind: "chat",
      steps: [
        "In Gemini on the web (gemini.google.com), open Settings, then Connected Apps.",
        `Under Custom apps, paste ${url} and press Next.`,
        `${allow} Needs a personal Google account in the US, in English.`,
      ],
    },
    {
      key: "claude-code",
      name: "Claude Code",
      kind: "agent",
      command: `claude mcp add --transport http ${NAME} ${url}\nclaude mcp login ${NAME}`,
      steps: ["Run the two commands below in your terminal.", allow],
      agentMessage: message,
    },
    {
      key: "codex",
      name: "Codex",
      kind: "agent",
      command: `codex mcp add ${NAME} --url ${url}\ncodex mcp login ${NAME}`,
      steps: ["Run the two commands below in your terminal.", allow],
      agentMessage: message,
    },
    {
      key: "gemini-cli",
      name: "Gemini CLI",
      kind: "agent",
      command: `gemini mcp add --transport http ${NAME} ${url}`,
      steps: ["Run the command below in your terminal.", `Start Gemini CLI, open its list of connections, choose ${NAME}, and sign in in the browser.`],
      agentMessage: message,
    },
    {
      key: "antigravity",
      name: "Antigravity",
      kind: "agent",
      command: `agy mcp add --type http ${NAME} ${url}`,
      steps: ["Run the command below in the Antigravity command line.", "Sign in to todopia in the browser when it asks, or paste the message below to your agent and let it do this."],
      agentMessage: message,
    },
    {
      key: "cursor",
      name: "Cursor",
      kind: "agent",
      oneClick: { label: "Add to Cursor", href: cursor },
      steps: ["Press Add to Cursor and confirm Install in Cursor.", allow],
      agentMessage: message,
    },
    {
      key: "vscode",
      name: "VS Code",
      kind: "agent",
      oneClick: { label: "Add to VS Code", href: vscode },
      steps: ["Press Add to VS Code and choose Install in the panel that opens.", `When VS Code asks to start ${NAME} or to sign in, agree. Then ${allow.charAt(0).toLowerCase()}${allow.slice(1)}`],
      agentMessage: message,
    },
    {
      key: "other",
      name: "Other",
      kind: "chat",
      steps: ["Look for a way to add a custom connector or app by its address.", `Paste ${url} as the address.`, "If it asks how to sign in, choose the browser sign-in."],
    },
  ];
}
