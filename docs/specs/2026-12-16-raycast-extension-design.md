# Raycast extension: quick add from anywhere on the Mac (design, 2026-12-16)

Status: built on `claude/raycast-quick-add-55671c` (2026-12-16). Not published: the Raycast Store submission and the
push wait for the owner's yes. Checked against a local stand: the consent page for Raycast's real document, the
exchange, an offline capture kept and sent later, the refresh, the duplicate check, the tasks in the Inbox and the
log. Not yet checked: Raycast's own sign-in step (its window, the redirect it sends), which needs the owner at
Raycast; and `author` in `package.json` must become his Raycast username before `ray lint` passes.

## Why

TickTick's Mac app adds a task from any app with a global hotkey. A browser or the PWA cannot register one. Raycast
can: every Raycast command can be given a global hotkey. A Raycast extension is TypeScript and React, it ships
through the Raycast Store with no Apple Developer fee, and the Store is a place where our audience looks for tools.
A native menu-bar app may come later; this is the first step.

## What a person does

1. Installs "todopia" from the Raycast Store (or, until then, runs it from this repository: the README).
2. Binds a hotkey to **Quick Add Task** in Raycast's settings (Raycast's own UI: Extensions → todopia → Hotkey).
3. Presses the hotkey in any app. Raycast opens with two fields: **Task** (focused) and **Notes** (optional; Tab
   reaches it). Types one line, presses Enter. Raycast closes and shows "Added to todopia". The task is in the Inbox.
4. The first time, Raycast opens todopia's consent page in the browser: the person signs in and presses Allow with
   "Allow changes" switched on (the same page as for an AI assistant; it names the app "Raycast", "an app on this
   computer"). The task typed before the sign-in is kept and sent after it.

No dates are parsed in v1: the server does not parse titles, and a date parser in the extension would be a second,
different one from the web's. The title goes in as typed.

## Where it lives

`integrations/raycast/`: a standalone npm package (the Raycast Store requires npm and a `package-lock.json`), with its
own `AGENTS.md`. It imports nothing from `web/`, `server/` or `proto/`, and nothing imports it. It is MIT-licensed
(`integrations/raycast/LICENSE`), because the Raycast Store requires MIT for every extension; the rest of the
repository stays AGPL-3.0 ([ADR 0080](../adr/0080-raycast-extension.md)). The root `AGENTS.md` map lists the
directory.

## Sign-in: Raycast's own Client ID Metadata Document, no server change

todopia's authorization server (ADR 0071) accepts public clients by an https **Client ID Metadata Document** (CIMD)
or by dynamic registration. Raycast 2.17 ships `OAuth.RedirectMethod.ClientIdMetadataDocument`: Raycast hosts one
document for every extension, `https://www.raycast.com/.well-known/oauth-client-metadata/raycast.json`
(`client_name` "Raycast"; `redirect_uris` include `com.raycast:/oauth`), and sends it as the `client_id`.

So the extension uses that method and todopia needs **no server change**:

- The grant store fetches and caches the document like any CIMD (Claude Code's included). Its redirect
  `com.raycast:/oauth` is a private-use scheme: `grant.IsNative`, so the consent page says "An app on this computer"
  with the caution line, and every approval is its own grant (ADR 0071 §5), listed in Settings → AI assistants as
  "Raycast". Raycast is not made a known assistant: that would need its mark in the web app, and a private-use scheme
  is no stronger proof than a loopback one.
- The token request is form-encoded with `client_id` = the document's URL, as todopia requires; the extension sends it
  itself (the PKCE client only runs the browser step). `resource` = `{server}/mcp` on both requests (RFC 8707).
- Scopes: `tasks:read tasks:write`. `tasks:read` is in every grant anyway; the extension uses it for one read (below).
  If the person leaves "Allow changes" off, the tool answers "view-only access": the extension keeps the capture and
  says to sign out (Raycast's extension preferences) and connect again with changes allowed.
- Access tokens live an hour; the extension refreshes with the rotating refresh token before a call when the token set
  says it has expired, and once after a `401`. A refused refresh (`invalid_grant`: disconnected in Settings, 90 days
  unused) drops the tokens and asks for a new sign-in on the next run the person starts.
- Self-host and the dev stand: an extension preference **Server** (default `https://todopia.app`). The CIMD is fetched
  by the todopia server from raycast.com, so a self-hosted server needs outbound https (as for any CIMD client).

The Go side gets an integration test only (`mcpapi`): Raycast's document, as served today, is accepted, its
`com.raycast:/oauth` redirect is matched, the consent page names it "Raycast", native, and Allow plus the exchange
give a token that `create_tasks` accepts. It fails if a later change to client checks would refuse Raycast.

## How it writes: the `create_tasks` tool on `/mcp`

The extension is an MCP client of one tool: `POST {server}/mcp`, JSON-RPC `tools/call` `create_tasks` with
`{"tasks":[{"title", "description"?}]}` (no list: the Inbox). The endpoint is stateless (`go-sdk` `Stateless`,
`JSONResponse`), so a call needs no `initialize` round trip. This keeps every write going through the sync engine as
the person (the payment gate, validation, the change log, the publish to their devices) and puts it in Settings → AI
assistants' log, undoable for 30 days (ADR 0072). No REST endpoint is added.

One capture is one call (the tool refuses a whole call for one bad item; a capture must not take another down).

## No lost captures

Every capture is written to Raycast `LocalStorage` **before** any network, under its own key (`capture:<id>`, so a
run that adds never races a run that removes), and removed only once todopia answered that it took it. Every run of
Quick Add sends the whole queue, oldest first; **Send Pending Tasks** (a no-view command with a 10-minute interval,
also runnable by hand) sends it in the background, never opening a sign-in.

- A run holds a lease in `LocalStorage` (`lock`, 30 s, renewed per capture) while it sends, so two runs (the hotkey
  pressed twice, the background command) never send the same capture at once. Quick Add waits up to 5 s for it;
  otherwise its capture stays queued for the holder or the next run.
- **Never sent twice.** `create_tasks` mints the task's id on the server and takes no idempotency key. Before a
  capture is sent it is marked `sentAt` (write-ahead). An answer from todopia settles it; an error that proves nothing
  was delivered (no network: `ENOTFOUND`, `ECONNREFUSED`, …) clears the mark; any other failure (a timeout, a reset, a
  `5xx`) leaves it. A marked capture is checked before it is sent again: `find_tasks` by its title, and a task with
  exactly that title whose UUIDv7 id was minted no earlier than five minutes before the capture's first send means it
  arrived — the capture is removed, not resent. (The one blind spot: the person typing the very same title elsewhere
  in those minutes. A server-side idempotency key on `create_tasks` would close it; not built, as it would change the
  tool's contract the day before Show HN.)
- **What the person is told:** "Added to todopia" when it went in; "Saved — will add to todopia when it's reachable"
  when it is queued (offline, `5xx`, a rate limit, a paused trial, view-only access, not signed in), with the reason in
  the HUD where it is the person's to fix. A capture todopia refuses for good (any other tool refusal, such as a title
  over 500 characters — the extension trims to 500 first) is copied to the clipboard, removed from the queue and the
  HUD says why: never dropped silently, never retried forever.

## UX

- **Quick Add Task**: `mode: no-view`, two text arguments (`title` required, `notes` optional). Enter sends; Raycast
  closes and shows a HUD. Nothing else to learn.
- **Send Pending Tasks**: `mode: no-view`, `interval: 10m`. Silent in the background; by hand, a HUD with what it sent.
- Preferences: **Server** (textfield, optional). Raycast adds "Log out" for the PKCE client's tokens itself.

## Tests

- `integrations/raycast`: vitest unit tests of the queue (persist before send, removal only after an answer, the
  lease, the write-ahead mark and the duplicate check, the error classes, the refusal path to the clipboard), the
  payload, the token refresh and the MCP call (against a fake `fetch`). `npm run build` and `npm run lint`
  (`ray lint`) green. `make check-raycast` runs them; like the Android and iOS gates it is not part of `make check`.
- `server/internal/api/mcpapi`: the integration test above.

## The owner's steps

- `git push` of the branch (nothing on the server changes, so no deploy is needed for production sign-in).
- Submitting to the Raycast Store: a pull request to `raycast/extensions` from his Raycast account (the `author` field
  is his Raycast username), with screenshots made with Raycast's Capture Window.
