# features/assistants

**What it is:** Settings → AI assistants (spec `docs/specs/2026-12-13-ai-assistants-design.md` §1.1, §6): Connect (the
assistants' tiles and the picked one's way in), Connected (the connections and their Disconnect) and Recent changes (the
assistants' changes of the last 30 days and their Undo). The consent page joins it later, as a lazy chunk of its own.

**Layer:** features (rank 6).
**May import:** core, ui, assistants (`lib/assistants`: the client, the catalogue, the marks), commands (types only today).
**Must not import:** app, and any other feature (rule `no-cross-feature`): `features/account`'s `Group` / `Row` / `Switch`
are out of reach, so the section draws its own cards in the settings' look (`--card` on the content's ground, rows divided
by a groove of `--background`, muted 15 px titles), as `features/billing`'s `PlanSection` does.

## Files

- `index.ts` — the chunk's facade (`assets/assistants-[hash].js`, `vite.config.ts`): `AssistantsSection`. `app/assistants-chunk.ts`
  loads it when the section shows; `app/SettingsHost` hands it to `features/account`'s `SettingsScreen` as the
  `assistants` snippet. `.size-limit.json` "settings assistants" counts it with `lib/assistants`' client
  (`assets/assistants-client-[hash].js`, shared with the commands' step) and the step (`assets/assistants-step-[hash].js`);
  `scripts/check-entry.mjs` `assistantsSources` keeps all of it out of the shell.
- `AssistantsSection {commands, client?, origin?, now?, clipboard?}` — loads the connections (`client.grants()`) and the first
  page of changes (`client.actions()`) on mount and holds them; Disconnect runs `assistants.disconnect {grantId, name}` (its
  button disabled while in flight), then reloads the connections whatever the outcome; Undo runs
  `assistants.undo {actionId, summary}` (disabled while in flight) and marks the row undone only on `{ok: true}`; "Show
  more" appends `client.actions(next)`. Defaults: `createAssistantsClient()`, `location.origin`, `Date.now`,
  `navigator.clipboard` (tests pass fakes).
- `ConnectPanel {origin, clipboard}` — the tiles (`role="group"` "Assistants", one `aria-pressed` button per catalogue
  entry, its mark and name; none picked at first) and, under them, the picked entry: its one-click link ("Add to Cursor",
  "Add to VS Code"), its steps (`ol`), a coding agent's command (`pre`, "Copy" named "Copy the command(s)"), the address
  (`code`, the primary "Copy" named "Copy the address"), "You'll sign in to todopia and press Allow — no keys to copy.",
  and for a coding agent "Copy a message for your agent" (its `agentMessage`) with the message in a `details` "Show the
  message", opened when copying it fails so the text can be selected by hand (closed again on another tile). One `role="status"` line says "Copied."
  (visually hidden while empty, so the live region is always in the tree); a clipboard that refuses shows a
  `role="alert"` "Couldn't copy. Select the text and copy it yourself.". The note under it is always there (what an
  assistant can and cannot do, spec §2; "Everything it changes shows up here and can be undone.").
- `ConnectedList {result, busy, now, ondisconnect}` — `ul` "Connected assistants": the mark, the name (" · on a computer"
  for a native connection, spec §1.2), "Can view" / "Can view and change", "Connected 13 Dec · last used 2 minutes ago",
  and Disconnect (named "Disconnect {name}"). Empty: "No assistant connected yet."; a failure: `role="alert"` `errorText`.
- `RecentChanges {actions, error, more, moreError, loadingMore, undoing, now, onundo, onmore}` — `ul` "Recent changes",
  each `li[data-action]`: the mark, the summary, "{assistant} · {time}", a `details` "What it changed" listing the titles at
  the time ("Untitled" for an empty one), and Undo (named "Undo {summary}") or "Undone". "Show more" while `next` is not
  "". Empty: "No changes in the last 30 days."; the first page's failure replaces the list, a later page's shows under it
  and "Show more" tries again.
- `words.ts` — `markOf(known, name)` (the catalogue's tile letters, else the name's first two characters), `dayMonth`
  ("13 Dec", the year when not this year's) and `ago` ("just now", "2 minutes ago", "3 hours ago", "yesterday", then the
  date), in the device's zone. Unit-tested in `words.test.ts`.

## Invariants

- **Every data change is a command:** Disconnect and Undo run `assistants.disconnect` / `assistants.undo`; the section
  never calls `client.disconnect` or `client.undo` itself. Picking a tile and copying are local UI (no data changes).
- **The lists are server data the section awaits** (like the import's runs; invariant 1 is about the person's own data).
  Every failure of a list is an inline `role="alert"` line with `errorText(code)`. Offline (a load answers `offline`), one
  `role="alert"` line "AI assistants need a connection." stands for both lists (Connect stays: it is local), and the window's
  `online` event loads them again.
- **Commands say their own outcome** (a notice: "Undone. 2 tasks kept the changes you made afterwards.", a failure's
  sentence, a refused undo's reasons): an `EffectOutcome` carries no value, so the section only learns `ok`; a row whose
  undo failed keeps its Undo, but a change undone already (`already_undone`) counts as done and reads "Undone".
- **Copy rule:** no "MCP", "OAuth", "token", "endpoint", "server", "JSON" or "transport" in the section's words; the address
  URL and a terminal command are exempt (ruling R43).

## Non-obvious facts

- The message's `details` uses `open={…}` with `ontoggle`, not `bind:open`: the binding's runtime helper lands in the
  shell's shared `ui` chunk (+73 B gz measured), the shell budget does not move.

- A row's Disconnect and Undo carry the row's name or summary in a visually hidden span, so a test's text locator of a name
  or a summary matches twice: the tests take `.first()` (the visible text comes first).
- `AssistantsSection.browser.test.ts` covers the three parts with a fake client and fake `commands`; `SettingsHost.browser.test.ts`
  covers the wiring through the real chunk; the server round trip is an e2e that comes with the consent page (`e2e-auth/assistants.spec.ts`).
