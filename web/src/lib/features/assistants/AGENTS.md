# features/assistants

**What it is:** Settings → AI assistants (spec `docs/specs/2026-12-13-ai-assistants-design.md` §1.1, §6): Connect (the
assistants' tiles and the picked one's way in), What assistants may see (Money and the Journal, each closed until the person opens it, ADR 0101), Connected (the connections and their Disconnect) and Recent changes (the
assistants' changes of the last 30 days and their Undo); and the consent page (§1.2, §3.1), the route
`/app/connect/<request>`, a lazy chunk of its own.

**Layer:** features (rank 6).
**May import:** core, ui, assistants (`lib/assistants`: the client, the catalogue, the marks), commands (types only today), widgets (`FullVersion`, the line at the Chill level, ADR 0110).
**Must not import:** app, and any other feature (rule `no-cross-feature`): `features/account`'s `Group` / `Row` / `Switch`
are out of reach, so the section draws its own cards in the settings' look (`--card` on the content's ground, rows divided
by a groove of `--background`, muted 12 px titles, 13 px text as the other settings sections), as `features/billing`'s `PlanSection` does.

## Files

- `index.ts` — Settings' chunk's facade (`assets/assistants-[hash].js`, `vite.config.ts`): `AssistantsSection`.
  `app/assistants-chunk.ts` loads it when the section shows; `app/SettingsHost` hands it to `features/account`'s
  `SettingsScreen` as the `assistants` snippet. `.size-limit.json` "settings assistants" counts it with `lib/assistants`'
  client (`assets/assistants-client-[hash].js`, shared with the commands' step and the consent page) and the step
  (`assets/assistants-step-[hash].js`); `scripts/check-entry.mjs` `assistantsSources` keeps all of it out of the shell.
  The consent page is not in it: `app/ConnectHost.svelte` imports `ConsentPage.svelte` itself, and the two are the lazy
  `consent` chunk (`assets/consent-[hash].js` with its sheet `ConnectHost-[hash].css`, `.size-limit.json` "connect").
  `words.ts` and `lib/assistants/marks.ts`, which both chunks use, are the shared `assets/assistants-words-[hash].js` (a
  group of ours in `vite.config.ts`: the default name, `words-*.js`, would be in neither entry's glob).
- `AssistantsSection {commands, sees, client?, origin?, now?, clipboard?}` — loads the connections (`client.grants()`) and the first
  page of changes (`client.actions()`) on mount and holds them; Disconnect runs `assistants.disconnect {grantId, name}` (its
  button disabled while in flight), then reloads the connections whatever the outcome; Undo runs
  `assistants.undo {actionId, summary}` (disabled while in flight) and marks the row undone only on `{ok: true}`; "Show
  more" appends `client.actions(next)`. Defaults: `createAssistantsClient()`, `location.origin`, `Date.now`,
  `navigator.clipboard` (tests pass fakes).
- `AssistantMark {known?, size?}` — an assistant's mark (decorative): its logo (an `img` of the file, or a CSS mask in
  the text colour for a `mono` one; the files are never inlined, `?no-inline`, and the mask's `url()` is quoted),
  "+" for Other, a plain app glyph for an app todopia does not know (never letters of its self-declared name).
- `ConnectPanel {origin, clipboard}` — the intro (what an assistant can and cannot do), the tiles (`role="group"`
  "Assistants", one `aria-pressed` button per named assistant, its logo over its name, three to a row at most; none picked
  at first), "Another app" (Other) under them and, under them, the picked entry: its one-click link ("Add to Cursor",
  "Add to VS Code"), its steps (`ol`), a coding agent's command (`pre`, "Copy" named "Copy the command(s)"), the address
  (`code`, the primary "Copy" named "Copy the address"), "You'll sign in to todopia and press Allow — no keys to copy.",
  and for a coding agent "Copy a message for your agent" (its `agentMessage`) with the message in a `details` "Show the
  message", opened when copying it fails so the text can be selected by hand (closed again on another tile). One `role="status"` line says "Copied."
  (visually hidden while empty, so the live region is always in the tree); a clipboard that refuses shows a
  `role="alert"` "Couldn't copy. Select the text and copy it yourself.". The intro is always there (what an assistant can and
  cannot do, spec §2; "Everything it changes shows up here and can be undone.").
- `WhatTheySee {sees, onchange}` — `ul` "What assistants may see": Money and Journal, each a label with its one line and a switch (drawn as
  the consent page's); `sees` comes from the person's settings through `app/SettingsHost`, the section runs `settings.assistantsSee {page, on}`.
  Local data: it shows offline too. The consent page asks the same two (ADR 0103).
- `ConnectedList {result, busy, now, ondisconnect}` — `ul` "Connected assistants": the mark, the name (" · on a computer"
  for a native connection, spec §1.2), "Can view" / "Can view and change", "Connected 13 Dec · last used 2 minutes ago",
  and Disconnect (named "Disconnect {name}"). Empty: "No assistant connected yet."; a failure: `role="alert"` `errorText`.
- `RecentChanges {actions, error, more, moreError, loadingMore, undoing, now, onundo, onmore}` — `ul` "Recent changes",
  each `li[data-action]`: the mark, the summary, "{assistant} · {time}", a `details` "What it changed" listing the titles at
  the time ("Untitled" for an empty one), and Undo (named "Undo {summary}") or "Undone". "Show more" while `next` is not
  "". Empty: "No changes in the last 30 days."; the first page's failure replaces the list, a later page's shows under it
  and "Show more" tries again.
- `ConsentPage {request, onclose, client?, zone?, assign?}` — the consent route's page, a `ui` `Dialog` over the planner
  (`labelledby` its own heading, no ×, `size="xs"`; centred, polish 2026-12-16): loads `client.request(request)` on mount
  ("Loading…"). Loaded: the bridge (the assistant's `AssistantMark`, three dots, todopia's `/logo.webp` on a tile; decorative),
  the heading "Connect {name} to todopia" (the server's name: for an unknown app that claims a known assistant's name, "an
  app calling itself “Claude”"), the host line (`host` for a known assistant, "An app at {host}" for another, "An app on
  this computer" when `native`), "Only allow apps you trust." when there is no `known`, the grants box (a list, one row a
  permission): "View tasks, lists, tags, goals & calendar" with an "Always" badge, under it Money and Journal, each a label with
  its one line and a checkbox (ADR 0103: they begin as the request's `sees` says; when it is `shared`, a line says they are the same
  for every assistant), and only when the request's `scopes` hold
  `tasks:write` "Create and edit tasks" over "Every change can be undone in Settings, except deleting from the trash" with the write switch at the row's
  end (a native checkbox, `role="switch"`, named by the first line and described by the second, on; the server grants it
  only when asked and switched on; a read-only request sends `write: false`), then Cancel / Allow (primary) as two equal
  columns and "You can disconnect it anytime in Settings → AI assistants." Each posts `client.decide(request, {allow, write, sees, zone})` (both buttons,
  the checkboxes and the switch disabled while in flight, a second answer ignored),
  then `assign(redirect)` and "Done — go back to {name}." (`role="status"`); a failed answer is a `role="alert"` line
  (`errorText`) with the buttons offered again. A request the server no longer has (`not_found` on read — expired,
  answered or never one — or `expired` / `not_found` on answer) replaces the page with "This request has expired. Start
  again from your assistant."; any other failure to load is an alert with "Try again". `Esc` or a click outside calls
  `onclose` without an answer (the request waits out its 10 minutes). **Focus stays in the dialog:** `ui` `Dialog` handles
  `Esc` and `Tab` on its panel only, so whenever the focused control is disabled or replaced — an answer in flight (the
  heading), its outcome (the Done line, the expired line, the refusal's alert), "Try again" ("Loading…", then the heading
  or the alert) — focus moves to the line that says what the page shows (`data-line`, `tabindex="-1"`, no ring). Defaults: `createAssistantsClient()`,
  `Intl.DateTimeFormat().resolvedOptions().timeZone`, `location.assign` (tests pass fakes). Its switch is drawn as
  `features/account`'s `Switch` (out of reach: `no-cross-feature`) and uses `checked` + `onchange`, not `bind:checked`
  (the binding's runtime helper would land in the shell's shared `ui` chunk, as `bind:open` did).
- `words.ts` — `dayMonth`
  ("13 Dec", the year when not this year's) and `ago` ("just now", "2 minutes ago", "3 hours ago", "yesterday", then the
  date), in the device's zone. Unit-tested in `words.test.ts`.

## Invariants

- **Every data change is a command:** Disconnect and Undo run `assistants.disconnect` / `assistants.undo`; the section
  never calls `client.disconnect` or `client.undo` itself. Picking a tile and copying are local UI (no data changes).
  The consent page's Allow and Cancel are the authorization flow's answer, not a planner action (as the auth screens'
  sign-in is not a command): the page calls `client.decide` itself.
- **The lists are server data the section awaits** (like the import's runs; invariant 1 is about the person's own data).
  Every failure of a list is an inline `role="alert"` line with `errorText(code)`. Offline (a load answers `offline`), one
  `role="alert"` line "AI assistants need a connection." stands for both lists (Connect stays: it is local), and the window's
  `online` event loads them again.
- **Commands say their own outcome** (a notice: "Undone. 2 tasks kept the changes you made afterwards.", a failure's
  sentence, a refused undo's reasons): an `EffectOutcome` carries no value, so the section only learns `ok`; a row whose
  undo failed keeps its Undo, but a change undone already (`already_undone`) counts as done and reads "Undone".
- **Copy rule:** no "MCP", "OAuth", "token", "endpoint", "server", "JSON" or "transport" in the section's or the consent
  page's words; the address URL and a terminal command are exempt (ruling R43).

## Non-obvious facts

- The message's `details` uses `open={…}` with `ontoggle`, not `bind:open`: the binding's runtime helper lands in the
  shell's shared `ui` chunk (+73 B gz measured), the shell budget does not move.

- A row's Disconnect and Undo carry the row's name or summary in a visually hidden span, so a test's text locator of a name
  or a summary matches twice: the tests take `.first()` (the visible text comes first).
- `AssistantsSection.browser.test.ts` covers the three parts with a fake client and fake `commands`; `SettingsHost.browser.test.ts`
  covers the wiring through the real chunk. `ConsentPage.browser.test.ts` covers the page's copy and states with a fake
  client and `assign`. The server round trip is `e2e-auth/assistants.spec.ts` (with `e2e-auth/fake-assistant.ts`, an
  assistant on this computer: dynamic registration, PKCE, a loopback callback): connect, a tool's task in the open app,
  Settings' lists, Undo, Disconnect (the next call is a 401); and a new account signing up from the consent page.
