# ADR 0080 — A Raycast extension in the repository: MIT, Raycast's own client document, writes through `/mcp`

- **Status:** Accepted (owner 2026-12-16: "давай сделаем прямо сейчас" — "let's build it right now", the Raycast
  quick add).
- **Context:** [Raycast extension spec](../specs/2026-12-16-raycast-extension-design.md). Builds on
  [ADR 0071](0071-assistant-access.md) (assistant access) and [ADR 0072](0072-assistant-writes-and-undo.md) (assistant
  writes and undo).

## Context

The owner wants TickTick's Mac quick add: a global hotkey that adds a task from any app. Raycast commands take global
hotkeys, and a Raycast extension ships through the Raycast Store. Three things in it are decisions beyond the spec's
detail: the license of its directory, how it is identified to todopia's authorization server, and the seam it writes
through.

## Decision

1. **`integrations/raycast/` is MIT-licensed.** The Raycast Store requires `"license": "MIT"` in every extension. The
   directory carries its own `LICENSE` (MIT, copyright the todopia project); the rest of the repository stays
   AGPL-3.0. Its icon is the todopia app icon (`web/public/app-icons/standard-512.png`), which stays under
   `LICENSE-ASSETS` and is not MIT: the extension's `LICENSE` says so. Contributions to the directory come under the
   CLA as everywhere else.
2. **Raycast's own Client ID Metadata Document identifies it**, not a document todopia serves and not dynamic
   registration. Raycast hosts one document for every extension
   (`https://www.raycast.com/.well-known/oauth-client-metadata/raycast.json`, `redirect_uris` `com.raycast:/oauth`
   among others), and todopia's server already accepts CIMD clients. So no server code changes, the same extension
   works against todopia.app, a self-hosted server and the dev stand, and Settings → AI assistants lists it as
   "Raycast", an app on this computer. Not a known assistant (no mark, the caution line stays).
3. **It writes through the `create_tasks` tool on `/mcp`**, as an AI assistant does, never a new endpoint: the
   capture goes through the sync engine as the person and is undoable from Settings for 30 days. The tool mints the
   task's id and takes no idempotency key, so the extension never sends a capture twice by checking with `find_tasks`
   before resending one that may have arrived (the spec's "No lost captures").

4. **One command** (owner, 2026-12-16, revision 2): Quick Add Task is a `view` command, a list whose search bar is
   the input (↵ adds; a form would need ⌘↵). It sends the queue when it opens and shows what still waits; there is no
   background command, so a saved task waits for the next time Quick Add opens. After the first task added it shows
   once the hint to set a hotkey, recommending ⌘⇧A, TickTick's, so people moving from TickTick keep their habit
   (Raycast cannot set a default hotkey).

## Consequences

- If Raycast changes its document (drops `com.raycast:/oauth`, renames itself), sign-in from the extension breaks
  until the extension follows; the `mcpapi` integration test pins the document as served on 2026-12-16 so a change on
  our side never breaks it.
- Every sign-in from the extension is its own grant (a native redirect, ADR 0071 §5); old ones expire after 90 days
  unused or are disconnected in Settings.
- A server-side idempotency key on `create_tasks` would close the one blind spot of the duplicate check (the same
  title typed elsewhere within minutes); it is left for later, not to change the tool's contract before the launch.
