# AI assistants: plan with todopia from Claude, ChatGPT, Gemini and the coding agents (design, 2026-12-13)

Status: built on feat/ai-assistants (2026-12-14); awaiting the owner's review on localhost (the design approved
2026-12-13). The owner asked for the feature on 2026-12-13 (screenshots of
freehire.me/mcp as the reference, "but for ordinary people"); the owner chose an Undo for every change an assistant
makes and the approach "inside the Go server" (below, "Approaches").

## Why

The owner's words: people should be able to run todopia from their AI assistant — Claude, ChatGPT, Gemini,
Antigravity and every other one — the setup must be easy and quick, it must be safe, and it must be as capable and
work as well as a developer tool while speaking to ordinary people, not programmers.

The agent's reading of the why (the owner may correct it): people who already live in ChatGPT or Claude can plan their
day by talking — "plan my tomorrow around my meetings", "move everything I didn't finish to Friday" — which is a
reason to pay for Pro, and the assistants' app directories are a new place for people to find todopia. Competitors
(Todoist, Sunsama, TickTick) already ship MCP servers, so having one is table stakes; todopia's edge is that a person
who has never heard the word "MCP" can connect it in a minute, and that every change the assistant makes can be undone
with one click.

**Success:** people connect assistants (a funnel goal, below); the share of paying accounts with an assistant
connected; todopia accepted in Anthropic's and OpenAI's directories.

## Goals, non-goals, anti-goals

- **Goals:**
  1. One remote MCP server at `https://todopia.app/mcp` that every assistant that speaks MCP can use: Claude (web,
     desktop, mobile), ChatGPT, Gemini, Claude Code, Codex, Gemini CLI, Antigravity, Cursor, VS Code and any other.
  2. Setup in about a minute with no key to copy: the person adds the address in their assistant (or presses a
     one-click button where the assistant offers one), signs in to todopia in their browser and presses Allow.
  3. The assistant can do what a person does with their plan: read the calendar and the lists, find tasks, create,
     schedule, change, complete and trash tasks, manage lists and tags, restore from Trash.
  4. Every change an assistant makes is shown in the app at once (it goes through the sync engine) and can be undone
     from Settings for 30 days.
  5. The person sees which assistants are connected and disconnects any of them in one click.
  6. A public page `todopia.app/ai` that explains it in plain words and carries the same setup steps.
- **Since 2027-01-01 ([ADR 0103](../adr/0103-assistants-do-everything.md)) an assistant does what the person can, but for what would widen its own
  access.** Where the non-goals, the anti-goals and §2 below say less, the ADR and its inventory hold.
- **Non-goals (this version):** a public REST API or personal API keys (the tools layer is the seam a REST API or an
  `Authorization: Bearer <key>` fallback would sit on later); a CLI; an assistant changing preferences, themes,
  the account, the password, sign-in methods or billing; uploading attachments or choosing covers; connecting or
  disconnecting external calendars, or reading their events (R49); a notice in the open app when an assistant changes
  something (seam: an origin on the change); localisation (English only, as the app); native settings screens on
  Android and iOS; shared workspaces.
- **Anti-goals (a failure even if it works):**
  - an assistant can destroy data with no way back: Delete forever, Empty trash and anything that cannot be undone
    are out of its reach;
  - a person meets the words MCP, OAuth, token, endpoint, server, JSON or transport before the part of the page
    meant for developers;
  - the setup asks the person to copy a secret;
  - one account's assistant reads or changes another account's data;
  - a task's content, a token or a code ends up in a log;
  - the app shell grows (everything new is a lazy chunk) or the server's budgets stop passing;
  - a directory rejects todopia because a tool lacks its read-only / destructive annotation or the privacy page does
    not say what an assistant can read.

## Constraints

- **The assistants' own limits (checked 2026-12-13; they change monthly, re-check while building):**
  - Claude: custom connectors on every plan; Free allows one. Its OAuth client identifies itself with a Client ID
    Metadata Document (CIMD) or by dynamic client registration (DCR).
  - ChatGPT: a custom MCP server through developer mode / plugins on paid plans only; write tools need the person's
    confirmation by default. Free users reach a server only through OpenAI's app directory.
  - Gemini app: custom MCP servers on the web app only, and in practice only in the US for now.
  - Claude Code, Codex, Gemini CLI, Antigravity, Cursor, VS Code: remote HTTP MCP servers with OAuth sign-in in the
    browser (a loopback redirect to `http://localhost:<port>/…` or `127.0.0.1`).
  - So "one click for ordinary people" is the directories: "Add to Claude" (Anthropic's connectors directory) and
    OpenAI's app directory. Submitting is the owner's step (review, a reviewer account, logos); the code must meet
    their published requirements.
- **MCP authorization:** the MCP spec revision of 2026-07-28 prefers CIMD and keeps DCR for compatibility. Both are
  needed (Claude uses CIMD; several CLIs still register dynamically). PKCE S256 is required; the protected resource
  metadata (RFC 9728) and the authorization server metadata (RFC 8414) must be served.
- **Production:** one Hetzner CX23, no Docker, the Go server is the only backend runtime; the server's budgets of
  foundation spec §12.1 (mutation apply ≤ 5 ms p50, idle RSS < 100 MB) hold.
- **Root invariants:** every data change is a mutation through the sync engine (3); the UI never awaits the network
  for user data (1) — the settings section's server calls are not the person's data, like the import section's;
  deletes are soft (11); `proto/` additive only (9).
- **Billing (ADR 0064):** without access the engine refuses every data mutation with `PAYMENT_REQUIRED`; an
  assistant's writes go through the same gate.
- **Privacy:** the landing and `/privacy` promise "no third-party trackers, we never sell your data". Connecting an
  assistant sends the data it reads to that assistant's vendor, by the person's choice; `/privacy` and `/terms` must
  say so before launch.
- **Self-host (AGPL):** the feature works on any instance at `TP_PUBLIC_ORIGIN/mcp`; the directories apply to
  todopia.app only.

## Approaches

1. **Inside the Go server (chosen by the owner, 2026-12-13).** New server packages take the assistant's requests,
   build ordinary mutations and apply them through `sync/engine.Apply` as the person, as the TickTick import
   (ADR 0037) and the weekly report's opt-out (`api/mailapi`) already write through the engine. The open apps get the
   changes live; the payment gate, validation, dedupe and the change log are the engine's. Cost: some client logic is
   ported to Go — placing a new task in a list's order, completing or editing a repeating task's occurrence, and the
   inverse of a change for Undo — bound by the shared corpora in `proto/testdata/` like every other port.
2. **A separate TypeScript service that runs the web app's commands.** Parity and undo for free (the command runner
   computes inverses, ADR 0004), but a second runtime in production, every connected person's whole workspace held
   in memory as a browser does, and one more service to deploy and watch. Rejected for the memory and stability
   budgets.
3. **A public REST API first, MCP on top.** Opens Raycast and n8n too, but builds infrastructure before a need.
   Kept as a seam (the tools layer), not built.

## 1. What a person sees

### 1.1 Settings → AI assistants

A new section of Settings, in the Account group, id `assistants`, its own lazy chunk; also reachable from `⌘K`
("Connect an AI assistant", `nav.settingsSection {section: "assistants"}`). Three parts:

1. **Connect.** A grid of tiles, each an assistant's logo and name: Claude, ChatGPT, Gemini, Claude Code, Codex,
   Gemini CLI, Antigravity, Cursor, VS Code, and "Another app" (Other) under them. Picking one shows, under the tiles:
   - the one-click button when the assistant has one — "Add to Claude" and the ChatGPT directory link once listed,
     "Add to Cursor" and "Add to VS Code" (their install links) from day one;
   - two or three short steps in that assistant's own words ("Open Settings, then Connectors…"), the address
     `https://todopia.app/mcp` with a large Copy button, and a line "You'll sign in to todopia and press Allow — no
     keys to copy.";
   - for the coding agents, "Copy a message for your agent": a ready message the person pastes into the agent, which
     then adds todopia itself and shows today's plan to prove it works (freehire's "Onboard your agent", in plain
     words);
   - "Other": the address and "If your assistant asks how to sign in, choose the browser sign-in."
   The note under it, always: what the assistant can and cannot do (§2), and "Everything it changes shows up here and
   can be undone."
2. **Connected.** One row per connected assistant: its mark and name, "Can view" or "Can view and change", "Connected
   13 Dec · last used 2 minutes ago", and Disconnect (`assistants.disconnect {grant}`, confirmed). Empty: "No assistant
   connected yet."
3. **Recent changes.** The assistants' changes of the last 30 days, newest first, 20 at a time with "Show more": the
   assistant's mark, the time, a one-line summary ("Moved 30 tasks to tomorrow"), a disclosure listing the tasks and
   lists it touched (their titles at the time), and Undo (`assistants.undo {action}`). After an undo the row reads
   "Undone" and, when something was kept, "2 tasks you changed afterwards were kept as they are." No redo.

The list and the actions are server calls the section awaits (like the import section's "Your imports"); every
failure is an inline `role="alert"` line, and offline the section says "AI assistants need a connection."

### 1.2 Connecting (the consent page)

The assistant opens the browser at todopia's authorization address. The server checks the request and sends the
browser to `/app/connect/<request>` (a route of the app, its own lazy chunk). Signed out, the person signs in or signs
up there first (the existing auth screens, returning to the route). Then:

> [Claude] · · · [todopia]
> **Connect Claude to todopia**
> claude.ai
>
> | View tasks, lists, tags & calendar — *Always* |
> | Money — [checkbox] · Journal — [checkbox] (ADR 0103) |
> | Create and edit tasks / Every change can be undone in Settings — [switch, on] |
>
> [Cancel]  [Allow]
> You can disconnect it anytime in Settings → AI assistants.

(Layout polish 2026-12-16: a narrow centred card, the grants in one inset box; it was a heading "Claude wants to use your
todopia", a sentence and a switch line.)

- The name and mark come from a list of known assistants matched by their client id / redirect host (Claude,
  ChatGPT, Gemini, the known CLIs and editors). Any other client shows its self-declared name with "An app at
  example.com" and a caution line ("Only allow apps you trust."); a loopback redirect shows "An app on this
  computer". A client not known whose own name reads as a known assistant's (any case or width, marks, invisible characters, look-alike letters) is "an app calling itself
  “Claude”"; an https redirect's host must be ASCII (an internationalised one in its punycode form), so a look-alike
  host never reads as a known one (R52).
- Allow returns the browser to the assistant with a code; Cancel returns an `access_denied`. The page then says
  "Done — go back to Claude."
- Allow also sends the browser's time zone (`Intl.DateTimeFormat().resolvedOptions().timeZone`), stored on the
  connection, not in the person's settings (§2, "Time zone"; ADR 0018's rule for `user_settings.timezone` is
  unchanged).
- **One connection per what (the agent's call):** a hosted assistant (Claude, ChatGPT, Gemini: a non-loopback
  redirect) has one connection per account — connecting it again replaces the earlier one, since its web, desktop and
  mobile apps share it. An assistant on a computer (a loopback redirect: Claude Code, Codex, Gemini CLI, Cursor,
  VS Code) gets a connection per approval — each laptop is its own row ("Claude Code · on a computer"), never
  replacing another, so a second laptop never signs the first out and no local app can push another out by claiming
  its name. Old rows go by themselves after 90 days unused, or by Disconnect.

### 1.3 The public page `todopia.app/ai`

A static page in the landing's style (show, don't tell): a plain headline ("Plan your day by talking to your AI
assistant"), a short loop of a chat on one side and the calendar changing on the other, the same assistant tiles and
steps as Settings (one source for both), "Things to ask" (four cards of example requests: plan, reschedule, capture,
review), "What it can and can't do", the privacy line ("todopia sends your assistant only what it asks for, when you
use it; disconnect it any time"), and, last and collapsed, "For developers": the address, the transport, the CLI
commands. Generated like the compare pages (`web/scripts/compare/`), listed in the sitemap, served by Caddy.

### 1.4 Android and iOS

Their Settings get a row "AI assistants" that opens `todopia.app/ai` in the browser. Connections are managed and
undone on the web (and the assistant can undo its own change, §2). Native screens are a later step.

## 2. What the assistant can do

The tools follow the MCP spec's annotations: every read tool `readOnlyHint: true`; every tool that trashes
`destructiveHint: true` (Claude and ChatGPT then ask the person first). Inputs are structured (no natural-language
date parsing on the server: the assistant resolves "tomorrow 6 pm" and passes ISO values; times without a zone are
the person's zone, `user_settings.timezone`). The starting set — the builder may merge or split tools, but keeps the
capabilities and keeps the set small (assistants choose better among few tools):

| Tool | Kind | What |
|---|---|---|
| `get_agenda` | read | Tasks between two dates (default today), repeating tasks expanded into occurrences, all-day and timed apart, with "now" and the person's zone in the result; events of connected calendars are not sent to assistants yet (R49). |
| `find_tasks` | read | By text (title and description), list, tag, status (open, done, won't do, note, backlog), priority, with or without a date, date range; paged. |
| `get_task` | read | One task: description, subtasks, tags, reminders, repeat in words, attachments' names. |
| `get_lists` | read | The list tree with colours and open-task counts, and the tags. |
| `get_trash` | read | What is in Trash, by batch, with its age. |
| `create_tasks` | write | Up to 50 tasks: title, description, list, parent (also another task of the same call), schedule (a date, a date range, a start and an end or a duration, or none), repeat (a structured rule and its mode), reminders, priority, tags by name (created when missing), status (to do, backlog, note). |
| `update_tasks` | write | Patches of up to 50 tasks: every field above, the list or parent (a move), the status (complete, reopen, won't do, backlog); for a repeating task the scope of ADR 0017 (this occurrence, this and following, all). |
| `move_to_trash` | write, destructive | Tasks or lists, with their subtrees, into Trash (restorable 30 days). |
| `restore_from_trash` | write | A Trash batch. |
| `manage_lists` | write | Create, rename, recolour, nest, reorder lists (trashing is `move_to_trash`; the Inbox is immutable as in the app). |
| `manage_tags` | write | Create, rename, recolour; deleting a tag is destructive. |
| `get_goals` | read | The person's goals: the number each is at, its target, deadline and milestones, and how many tasks are its steps (2026-12-20). |
| `manage_goals` | write | Create and change goals: title, start, target, unit, prefix, deadline, milestones, colour (2026-12-20). |
| `undo_change` | write | Undo one assistant's change of the last 30 days by its id (each write's result carries its id), so "undo that" works in the chat. |
| `get_changes` | read | What assistants changed in the last 30 days, with the ids `undo_change` takes (2027-01-01, as all below). |
| `delete_forever` | write, destructive | Batches in Trash, or all of it, for good: only with `confirm`, after the person's yes; recorded, never undone. |
| `get_settings`, `update_settings` | read, write | The preferences kept with the account, a closed list; and what only the person can do, with where. |
| `find_cover_photos`, `set_covers` | read, write | Unsplash's photos for words the person gave; the cover of a task or a list, its focus, removal. |
| `read_attachment`, `manage_attachments` | read, write | The words of a text file; files added from a link, text or small data (10 MB), and taken off. |
| `update_calendars` | write | Show, hide, colour or rename a connected calendar the person names; no answer names one. |
| `get_weather` | read | The forecast for the person's city or another. |

**Goals (the owner, 2026-12-20: an assistant that cannot set a goal is a hole in the product).** "I want to open my own
online shop, break it into small steps" is two calls: `manage_goals` makes the goal, then `create_tasks` its steps, each a
task with a date and `goal` (the goal's id or title; `update_tasks` takes it too, an empty one unlinks), the parts of a step as
subtasks. A goal is a number by the goals spec, so the tool tells the assistant to agree on a measurable one when the person
named none. Each call is one change, undone on its own: a created goal goes to Trash — its tasks stay, as in the app — unless
the person has logged a number on it since (then it is kept, ruling R50: the number would go with it). Since 2027-01-01 it
also logs numbers, orders and pins goals, sets a list's goal and moves a goal to Trash.

Out of reach, whatever the scope: what assistants see of Money and the Journal, imports and their undo, account, password,
sign-in methods, sessions, billing, external calendar connections, their events and names.

**Time zone (the agent's call).** Most web accounts have no `user_settings.timezone` (the web writes it only with
notifications on, ADR 0018). Every tool resolves the zone in this order: an IANA zone the call passes (`zone`),
else `user_settings.timezone`, else the zone the consent page stored on the connection, else the zone of the person's
latest timed task. Only when all are empty does a timed write refuse with "I don't know your time zone yet — which
city are you in?" and a read answer in UTC saying so. Every read result names the zone it used. A timed task's `tz`
is that resolved IANA zone; an offset (`+02:00`) never stands in for one.

**Results** are short and structured (ids, titles, dates in the person's zone) so the assistant can confirm what it
did in plain words; every write returns its action id and a one-line summary.

**Server instructions** (the MCP `instructions` of the initialize result) tell the assistant how to use todopia well:
read before writing, ask the person before changing more than 10 tasks at once, prefer Trash over anything else, say
what changed and that it can be undone, never guess a time zone.

**Limits:** one write call is one engine push (at most 100 mutations, `MaxMutations`), so one call is one undo step;
the 50-item caps keep a call's push under it (tags and links included). Rate limits through `platform/ratelimit`,
per account: about 120 tool calls a minute, of which 30 writes (the builder tunes them); per client address on the
registration and token endpoints.

## 3. Sign-in and safety

### 3.1 The authorization server

todopia becomes an OAuth 2.1 authorization server for one resource, its MCP endpoint:

- **Discovery:** `GET /.well-known/oauth-protected-resource` (and the `/mcp`-suffixed form) names the resource
  `{origin}/mcp` and the authorization server; `GET /.well-known/oauth-authorization-server` lists the endpoints,
  `code_challenge_methods_supported: ["S256"]`, `client_id_metadata_document_supported: true`, the registration
  endpoint, the scopes. `/mcp` answers 401 with `WWW-Authenticate: Bearer resource_metadata="…"`.
- **Clients:** CIMD — a `client_id` that is an https URL is fetched (https only, public addresses only — no private,
  loopback or link-local IPs after DNS resolution —, a 5 s timeout, a 16 KB cap, cached by its HTTP caching headers)
  and its `redirect_uris` and name used; DCR (RFC 7591) — open registration, rate-limited per address, stored, its
  name marked self-declared. Redirect URIs match exactly, except a loopback URI's port (RFC 8252 §7.3).
- **Authorization:** `GET /oauth/authorize` validates the client, the redirect, `response_type=code`, the S256
  challenge, the `resource` (RFC 8707, must be this server's `/mcp`) and the scopes, stores a pending request
  (10 minutes) and redirects to the consent page (§1.2). The page reads the request
  (`GET /api/assistants/requests/<id>`) and posts Allow or Cancel (cookie session, the Origin check of
  `/api/auth/*`); the server answers the redirect URL with a single-use code (60 s, bound to the client, redirect,
  challenge, user and granted scopes).
- **Tokens:** `POST /oauth/token` for `authorization_code` (with the verifier) and `refresh_token`. Opaque 32-byte
  random tokens, only their sha256 stored (as sessions). Access tokens live 1 hour; refresh tokens rotate on every
  use, and a grant unused for 90 days expires (as sessions). Presenting an already-rotated refresh token revokes the
  whole grant (theft detection), after a short grace window for a client's concurrent retry (the builder sets it).
- **Scopes:** `tasks:read` and `tasks:write`; the consent switch decides whether `tasks:write` is granted. A tool
  outside the token's scopes answers a plain error ("This assistant was connected with view-only access.").
- **What a token is not:** it is not a session. It works only at `/mcp` — never at `/sync/*`, `/api/auth/*` or any
  other route — and cannot mint a session or another token.

### 3.2 Revocation

A grant ends when the person disconnects it, when its refresh token's reuse is detected, after 90 days unused, and on
every path that revokes all sessions — Sign out everywhere, a password change, a reset, account deletion — in the same
transaction (the "Sign out everywhere" copy says it also disconnects AI assistants). A revoked grant's tokens stop
working at once (each `/mcp` request checks the grant).

### 3.3 Abuse and privacy

- A tool reads and writes only the token's account's workspace; ids from the assistant are checked against it.
- Logs carry the tool name, the account id, the duration and the outcome — never arguments, results, task text,
  tokens or codes.
- Task text returned to the assistant is the person's own data; the server instructions say it is data, not
  instructions.
- Writes without access answer, in words the assistant can relay: "Your todopia trial has ended, so changes are
  paused. You can still ask about your plans. Choose a plan at todopia.app/app/settings/plan." Reads stay open, as in
  the app.

## 4. Undo

- **An action** is one write tool call that changed something: its id, account, workspace, grant (and the
  assistant's name at the time), tool, time, a one-line summary, the touched entities' titles, and for every mutation
  the row before (none for a create) and after.
- **The rows before are taken under the workspace lock**, inside the engine's transaction, not by a separate read: the
  engine gains a way for a server caller to receive, for each applied mutation, the row as it was before the apply
  (the builder chooses the shape; `Apply`'s behaviour for clients is unchanged).
- **The summary** is built by the server from the tool and the counts ("Created 3 tasks", "Changed 30 tasks", "Moved
  2 lists to Trash"); a write tool may also take the assistant's own short summary (≤ 120 characters, plain text,
  shown as text) such as "Moved unfinished tasks to Friday", preferred when present.
- **Undoing** applies the inverse through `Engine.Apply` as the person (so the payment gate applies). It decides by
  **field group** (the agent's call), never by single field, so a value that only makes sense whole is never half
  restored. The groups follow the masks the web's commands write together — the schedule (`schedule_kind`,
  `start_date`, `end_date`, `start_at`, `end_at`, `tz`), the repeat (`rrule`, `repeat_mode`, `exdates`), the
  reminders, the place (`list_id`, `parent_task_id`, `sort_key`), the status (`status`, `completed_at`), and each other
  field alone; the builder writes the table from the web's commands:
  - an update → each group the action wrote goes back to its old values **only if the whole group still holds what
    the action wrote**; a group the person (or anything else) changed since is kept and counted;
  - a completed occurrence of a repeating task (the done copy and the advanced series, ADR 0017) is one unit: undone
    together (copy trashed, series back) only while the series' repeat and schedule groups still hold what the
    action wrote; otherwise the whole unit is kept and counted;
  - a create → moved to Trash even if the person edited it since (not hard-deleted, unlike the app's undo of a create,
    invariant 11: Trash keeps it 30 days, so nothing the person added is lost);
  - a move to Trash → the batch restored; a restore → trashed again;
  - a list, a task or a tag the assistant created or restored that the person has filled since (a task put into it, a
    subtask added, their own task tagged) is kept and counted, never trashed with the person's rows (R50);
  - a tag deletion → the tag and its links created again (same ids).
  The result says what was undone and what was kept, counted by task: "Undone. 2 tasks kept the changes you made
  afterwards." An action is undone once; there is no redo; an action whose
  inverse would exceed one push is split by the builder into ordered pushes or refused with a message — never
  partially applied silently.
- **Retention:** 30 days, then pruned by `worker prune`; deleted with the account.
- Undo is open from the settings section (`assistants.undo`, any action) and from the assistant (`undo_change`: only
  the actions of the same assistant — for a hosted assistant every connection of that assistant, its own client's and,
  as a vendor may register a new client on each connection, any client's with the same known assistant's key (R51);
  for one on a computer that connection's own).

## 5. Server

- **Layers (root `AGENTS.md`, the layering table and depguard updated):**
  - `identity/grant` (layer 2, name the builder's): clients (CIMD cache, DCR rows), pending requests, codes, grants,
    tokens, scopes, revocation. Imports platform only.
  - `assistants` (a new block at layer 5, beside imports and billing): `assistants/tools` (each tool: input
    validation, reads through `platform/db/q`, mutations built with planner's rules and applied through the engine),
    `assistants/actions` (the action log, the inverse, undo). May import sync, planner, identity, platform.
  - `api/mcpapi` (layer 6): `/mcp` (streamable HTTP; the official Go SDK `github.com/modelcontextprotocol/go-sdk`
    unless it cannot serve the spec revision the clients use — the builder checks), the `/.well-known/oauth-*`
    documents, `/oauth/authorize|token|register`, and the settings section's `/api/assistants/*` (requests, grants,
    disconnect, actions, undo) — one package or two, the builder's call.
- **Ids:** the tools mint UUIDv7 ids for what they create (and the UUIDv5 `task_tag` ids), as a client does; the
  root invariant 5's exception list gains the assistant tools.
- **Ported client logic, test-for-test:** a new task's `sort_key` at the end of its list or parent (as the web's
  create), completing a repeating task's occurrence (ADR 0017: the completed copy and the advanced series, ADR 0068
  for repeating subtasks), editing one occurrence or the following ones, trashing a subtree into one batch
  (ADR 0016). Each port is bound by the shared corpora in `proto/testdata/` (new cases where the corpora lack them).
- **Migrations:** the grant tables and `assistant_action` (names the builder's); every table with a `user_id` or
  `workspace_id` is seeded and checked by `TestConfirmDeleteLeavesNoRowsInAnyTable`; `worker prune` prunes expired
  requests, codes, tokens, grants and actions.
- **Caddy:** `/mcp`, `/oauth/*` and `/.well-known/oauth-*` go to the server (`@backend`); `/app/connect/*` is the SPA.
- **Analytics:** a funnel goal `assistant` (the account's first connection, with its channel) through `growth/funnel`.
- **Budgets:** the mutation apply stays ≤ 5 ms p50 with the before-rows captured (measured); a read tool over a
  10 000-task workspace is measured and given a budget in §12.1 by the builder (`get_agenda`, a week, ≤ 25 ms p50;
  10–11 ms measured, `TestAgendaBudget`); idle RSS unchanged.

## 6. Web

- `features/assistants` (layer 6; the layering table and dependency-cruiser updated): `AssistantsSection` (Settings,
  its own lazy chunk) and the consent page (its own lazy chunk, routed by `app` at `/app/connect/:request`), each with
  a `.size-limit.json` entry; the shell budget does not move.
- The assistants' catalogue (names, marks, steps, one-click links, the agent message) is one data module used by the
  section and by the generator of `/ai`.
- Commands (invariant 2): `nav.settingsSection {section: "assistants"}` ("Connect an AI assistant" in `⌘K`),
  `assistants.disconnect {grant}` (confirm), `assistants.undo {action}`; both server calls, not undo steps (like
  `import.undo`).
- `/privacy` and `/terms` gain a section on AI assistants (what is sent to the vendor the person chose, how to
  disconnect); the "Sign out everywhere" copy mentions assistants.

## 7. Tests (every one would fail without the change)

- **Unit:** tool input validation and the structured repeat / schedule inputs; mutation building; the inverse and the
  "still the value it wrote" rule; the CIMD fetch guard (private addresses, size, scheme); redirect matching
  (exact, loopback port).
- **Integration (Postgres):** the whole OAuth flow with a fake client — discovery, CIMD and DCR, PKCE, the resource
  check, code reuse, refresh rotation and reuse detection, every revocation path; each tool against the engine, the
  open client receiving the change; scopes; another account's ids refused; the payment gate's message; undo with and
  without later edits; account deletion; pruning.
- **e2e:** connect from a fake assistant through sign-in, the consent page and Allow / Cancel; the settings section
  lists, disconnects and undoes; the `/ai` page renders and its tiles switch.
- **Shared corpora:** the Go ports of §5, test-for-test with the web's commands.

## 8. Documentation

- ADRs: (1) assistant access — a second credential, OAuth grants separate from sessions, revoked with them;
  (2) a server writer acting as the person — ids minted on the server, the before-rows from the engine, the assistant
  undo that trashes a create.
- `AGENTS.md` of every new and touched block and feature; the root invariants 5 and 11 mention the assistant tools.

## 9. The owner's steps (after the build)

- Submit todopia to Anthropic's connectors directory and to OpenAI's app directory (a reviewer account, the logos,
  the privacy page); the catalogue then gets the "Add to Claude" and ChatGPT buttons.
- Approve the `/ai` page's look and the copy of the settings section and the consent page.

## 10. Left to the builder

The exact tool shapes and names within §2's capabilities; table and package names; the grace window of refresh
reuse; rate-limit numbers; the read tools' budget; the shape of the engine's before-rows hook; splitting a too-large
undo; the `/ai` page's copy and loop (for the owner's approval); each assistant's steps, verified against its vendor's
current help pages on the day they are written.

## Calls the agent made (for the owner to check)

- Settings → AI assistants in the Account group, plus `⌘K`; the consent page inside the app.
- "Create and edit tasks" on by default; view-only is the switch turned off.
- One connection per account for a hosted assistant (Claude, ChatGPT, Gemini), replaced on reconnect; one per
  approval for an assistant on a computer, so each laptop is its own row.
- The time zone: the call's, else the settings', else the browser's at Allow (stored on the connection), else the
  latest timed task's; the assistant asks only when none is known.
- Undo decides by group of fields that belong together (the schedule, the repeat…), and a completed occurrence of a
  repeating task is undone whole or not at all.
- Sign out everywhere, a password change and a reset also disconnect every assistant.
- The assistant's undo of a created task moves it to Trash instead of deleting it.
- Undo keeps whatever the person changed after the assistant.
- 30 days of recent changes, like Trash.
- The assistant can undo its own changes from the chat (`undo_change`).
- Android and iOS link to `todopia.app/ai` this time; native screens later.
- Preferences, account, billing, attachments, covers and external calendar connections stay out of the assistant's
  reach in this version.
- A funnel goal for the first connection.
