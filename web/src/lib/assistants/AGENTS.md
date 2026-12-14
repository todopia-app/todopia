# lib/assistants

**What it is:** the web's side of the AI assistants (spec `docs/specs/2026-12-13-ai-assistants-design.md` §1.1, §1.2, §6):
`client.ts`, the HTTP client of `/api/assistants/*` (the consent request and its decision, the connections, the
assistants' recent changes and Undo), and `catalog.ts` + `marks.ts`, the one data module of the assistant tiles that
Settings, the consent page and the generator of the public `/ai` page share.

**Layer:** 2 (`scripts/layers.mjs`, rule `assistants-not-upward`).
**May import:** core (it imports nothing today).
**Must not import:** sync, auth, ui, push, blob, imports, calendars, mascot, weather, billing, stats, model, commands,
widgets, features, app, `src/sw/` (rank-2 layers never import each other). `commands` (the `assistants.*` steps) and
`features/assistants` import it.

## Invariants

- **Server operations the UI awaits**, like sign-in and the import: not the person's data written locally, so invariant 1
  is untouched. Never throws: every failure is an `AssistantResult` with a code and `errorText` words it
  (`AssistantErrorCode`, a `Record` of sentences: a code without one does not compile). `refused` carries the server's
  `reasons` (`{title, reason}`), `rate_limited` the `Retry-After` seconds as `retryAfter`. The server's own `error` field
  wins over the status. `fetch` is resolved at call time.
- **Bundling:** `client.ts` is its own chunk (`assets/assistants-client-[hash].js`, `vite.config.ts`), shared by Settings →
  AI assistants' chunk (with `catalog.ts`), the consent route's chunk (`consent`) and the commands' step; `marks.ts`, with
  `features/assistants/words.ts`, is `assets/assistants-words-[hash].js`, shared by Settings' and the consent route's
  chunks; none of it is ever in the shell (`scripts/check-entry.mjs` `assistantsSources`).
- **Methods:** `request(id)`, `decide(id, {allow, write, zone})`, `grants()`, `disconnect(id)` (a 204, value `undefined`),
  `actions(cursor?)` (20 a page, `next` is `""` at the end), `undo(id)`.
- **`catalog.ts` imports nothing and uses only erasable TypeScript** (types: no enums, namespaces or parameter
  properties): the `/ai` generator imports it under Node's type stripping (`node -e 'import("./catalog.ts")'` works).
  `catalog(origin)` is a function of the origin (a self-host's address differs); the address is `address(origin)` =
  `origin + "/mcp"`.
- **Copy rule:** prose (`steps`, `agentMessage`, `errorText`) never says MCP, OAuth, token, endpoint, server, JSON or
  transport (`catalog.test.ts` checks it); the address URL and a terminal `command` (one command per line, shown as
  code) are exempt (ruling R43). Steps are two or three short sentences in the app's own words.
- **One-click:** Cursor (`cursor://anysphere.cursor-deeplink/mcp/install?name=todopia&config=<base64 of {"url"}>`,
  config URL-encoded) and VS Code (`vscode:mcp/install?<URL-encoded {name,type:"http",url}>`) from day one. **Claude and
  ChatGPT have none yet:** their directory listings come later (the owner's steps after the build, spec §9); then their entries gain `oneClick`.
- **Marks are the assistants' own logos** (the owner's call, 2026-12-14): SVG files in `marks/`, named by `marks.ts`
  (`icon`, `mono` for a one-colour glyph drawn in the text colour), from @lobehub/icons (MIT) 1.107.0 and, for VS Code,
  the file VS Code ships. Each is its owner's trademark, shown only to name the assistant. Settings loads them as image
  files (`features/assistants/AssistantMark.svelte`), the static `/ai` page inlines them (`scripts/compare/logos.mjs`).
  "Other" has none: its `initial`.

## Non-obvious facts

- **The steps were written from the vendors' help pages on 2026-12-14** and vendors rename their screens (ChatGPT's
  "Plugins", Gemini CLI's replacement by the Antigravity CLI): recheck `catalog.ts` against these before a launch.
  Claude: support.claude.com/en/articles/11175166 (Customize › Connectors › Add custom connector; team owners add it in
  Organization settings). ChatGPT: help.openai.com/en/articles/12584461 (Plugins › plus › custom connection, web only,
  workspace plans need an admin's permission). Gemini: support.google.com/gemini/answer/17209137 (Settings › Connected
  Apps › Custom apps; web, US, English, personal account). Claude Code: code.claude.com/docs/en/mcp
  (`claude mcp add --transport http`; `claude mcp login <name>` runs the sign-in from the shell, "Authenticate from the
  command line", rechecked 2026-12-14; `/mcp` in a session is the other way). Codex: learn.chatgpt.com/docs/extend/mcp
  (`codex mcp add --url`, `codex mcp login`). Gemini CLI: geminicli.com/docs/tools/mcp-server (`gemini mcp add
  --transport http`, sign-in inside a session). Antigravity: antigravity.google/docs/mcp (`agy mcp add --type http`;
  the IDE's raw config file is left to the pasted message). Cursor: the install-link page of its docs. VS Code:
  code.visualstudio.com/api/extension-guides/ai/mcp (`vscode:mcp/install`); its user guide
  (code.visualstudio.com/docs/copilot/customization/mcp-servers) says only that VS Code asks to trust, start and sign in
  as it goes, so the second step says "When VS Code asks to start todopia or to sign in, agree."
