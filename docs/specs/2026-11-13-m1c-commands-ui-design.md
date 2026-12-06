# M1c — Commands, Undo/Redo, First UI Design

- **Status:** implemented (M1c done). As-built deviations: [plan](../plans/2026-11-13-m1c-commands-ui.md#as-built-deviations).
- **Parent:** [foundation design](2026-11-11-foundation-design.md) §6.7 (undo), §7 (web client),
  §8 (commands), §13 (M1 "done when"). Finishes the account work left by
  [M1b](2026-11-12-m1b-identity-design.md) §1 ("in-app sign-out button and account settings UI →
  M1c, as commands"). Clarifies foundation invariant 4 and §8.2 in
  [ADR 0004](../adr/0004-command-results.md).
- **Milestone split:** M1a sync engine (done) → M1b identity (done) → **M1c** (this). M1 is done
  per foundation §13 when M1c is.
- **Development is local-only.**

---

## 1. Goal and scope

**Goal:** a signed-in person sees the first real todopia screen, creates, renames, completes
and deletes tasks in the Inbox, undoes and redoes every one of those actions with `⌘Z` / `⇧⌘Z`,
and manages the account (sign out, sign out everywhere, change password, link/unlink providers,
delete account) — every action a registered command.

**In scope:**

- The command layer (`web/src/lib/commands`): registry, runner with generic inversion, undo/redo
  stacks, keymap (single keys and `mod+` combos), menus derived from the registry.
- Model (`web/src/lib/model`): Inbox selectors and task mutation builders.
- The first UI: design tokens and primitives (`ui`), `CommandMenu` / `TaskRow` /
  `NewTaskInput` (`widgets`), the Inbox sidebar and account features, the app shell with a top
  bar, a tiny router and the UI ports commands use (confirm, notify, navigate, focus).
- Account commands and the settings screen `/app/settings`; the result of an OAuth link flow
  (`/app?linked=` / `?error=`) shown as a toast.
- The cross-tab sign-out race fix (Web Locks) from HANDOFF §5.
- Removing the temporary `window.__tpAccount` e2e hook and the `VITE_E2E` build; e2e drives the
  UI instead.
- Running the performance budget tests in their own sequential pass (they flake under the
  parallel Vitest run).

**Out of scope (later milestones):**

- `⌘K` palette, two-key sequences (`g i`), the full §8.3 shortcut set, a selection model
  (`j`/`k`/`x`/`Backspace`), the `?` cheat sheet → **M4**.
- Custom lists, nesting, grouping, drag-and-drop reorder, subtasks, the TaskEditor popover/modal,
  priority/tags/description → **M2**. Calendar → **M3**. Trash view, backlog → **M5**.
- A theme setting (needs `user_settings`; the UI follows the system theme until then).
- No server, protocol or migration changes.

**Decisions taken in brainstorming:**

| # | Decision |
|---|---|
| B1 | Commands are reached through an account menu built from the registry and the settings screen; `⌘K` stays in M4. |
| B2 | Task CRUD without a selection model: `c` / input to create, inline rename, checkbox, hover delete button and a context menu. |
| B3 | The final layout from day one: top bar, empty main area (the calendar's place), Inbox in the right sidebar. |
| B4 | Generic inversion: commands return mutations; the runner computes the inverse from the visible pre-image (foundation §6.7). |

---

## 2. Command layer (`lib/commands`, layer 4)

### 2.1 Types

```ts
type CommandResult =
  | { kind: "data"; mutations: Mutation[]; inverse?: Mutation[] } // inverse: runner computes it when absent
  | { kind: "effect"; done?: Promise<EffectOutcome> }             // no mutations, never on the undo stack
  | null;                                                         // not applicable now: nothing happened

type EffectOutcome = { ok: true } | { ok: false; error: AuthErrorCode | "cancelled" };

interface Command<A> {
  id: CommandId;               // 'task.create', 'account.signOut', 'app.undo'
  title: string;               // menu label (and the future ⌘K entry)
  keywords?: string[];
  shortcut?: string;           // grammar in §2.5
  danger?: boolean;            // rendered red in menus
  when?: (ctx: CommandContext, args: A) => boolean;
  run: (ctx: CommandContext, args: A) => CommandResult;
}
```

`CommandId` and each command's argument type come from one `interface CommandArgs` map
(`'task.rename': { id: string; title: string }`, `'app.undo': void`, …), so
`run(id, args)` is type-checked. Commands are defined in `commands/defs/{task,account,app}.ts`
and collected in one registry; ids are unique (checked at registration, a duplicate throws).

### 2.2 Context and UI ports

```ts
interface CommandContext {
  engine: SyncEngine;           // the signed-in account's engine
  account: Account;             // model/account controller
  auth: AuthClient;             // for account calls that the controller does not wrap
  inboxId(): string | undefined;// model selector (§3.1); undefined until the first bootstrap
  ui: UiPorts;
  now(): Date;
}

interface UiPorts {
  route(): Route;
  navigate(route: Route): void;                      // Route = {name:'home'} | {name:'settings', dialog?: 'deleteAccount'}
  confirm(o: ConfirmOptions): Promise<boolean>;      // {title, body, confirmLabel, danger?}
  focus(target: FocusTarget): void;                  // {kind:'newTask'} | {kind:'taskTitle', id}
  notify(n: Notice): void;                           // §4.5
}
```

`app` implements the ports (layer 7), so commands never import features or components. Commands
never call `fetch` or write the store: data goes through `engine.mutate` (via the runner),
account calls go through the `model/account` controller or the `AuthClient` (ADR 0004).

### 2.3 Runner

`createCommands(ctx, registry)` returns the runtime of one signed-in session:

```ts
interface Commands {
  run<K extends CommandId>(id: K, args: CommandArgs[K]): RunOutcome; // 'ran' | 'unavailable' | Promise<EffectOutcome>
  available<K extends CommandId>(id: K, args: CommandArgs[K]): boolean;
  undo(): void;
  redo(): void;
  readonly canUndo: boolean;    // reactive
  readonly canRedo: boolean;    // reactive
  handleKey(e: KeyboardEvent): boolean; // §2.5; true when a command ran
  dispose(): void;              // unsubscribes from engine.onReject
}
```

`app` creates it whenever `account.engine` changes (and disposes the old one), so the stacks
belong to one engine: signing out or switching users clears them. `run` checks `when` (false →
`'unavailable'`, nothing happens), calls the command, and for a `data` result applies the
**step** (below) and pushes its inverse on the undo stack, clearing the redo stack. An empty
`mutations` list is treated as `null`. For an `effect`, `run` returns its `done` promise (or
`'ran'`).

**Applying a step** (`apply(mutations) → inverse`), used by `run`, `undo` and `redo` alike:

1. **Fresh identity.** Every mutation gets a new `clientMutId` (`uuidv7()`); a `DELETE` gets a new
   `trash_batch_id` (the server refuses a batch id that is already used). Patches are cloned.
2. **Inverse from the pre-image.** Walking the mutations in order over a scratch overlay seeded
   from the visible store (`engine.tasks` / `engine.lists`, cloned), each mutation's inverse is
   computed against the overlay, then the mutation is applied to the overlay with the sync
   layer's pure `rebase` (exported from `lib/sync` for this). Inverses are collected in reverse
   order. Rules:

   | Mutation (target pre-image `p`) | Inverse |
   |---|---|
   | `CREATE` | `PURGE` of the same id |
   | `PURGE` (p exists) | `CREATE` of `p`'s id with every **client-settable** field of `p` in the patch and in the mask (the server reads only masked fields on create). Server-owned fields are never sent: task `workspace_id`, `completed_at`, `created_at`, `updated_at`, `deleted_at`, `trash_batch_id` (mirror of `taskMask.owned` in `server/internal/sync/entity/task.go`; the list equivalent likewise); a done task's `completed_at` is set again by the server's `Normalize` |
   | `UPDATE` with mask `M` (p live) | `UPDATE` with mask `M` and `p`'s values for `M`; a field unset in `p` stays unset in the patch, which clears it |
   | `DELETE` (p live) | `RESTORE` with the `DELETE`'s (fresh) `trash_batch_id` |
   | `RESTORE` with batch `b` (p trashed in `b`) | `DELETE` with batch `b` (step 1 then gives it a fresh batch when it is applied) |
   | target missing, or `UPDATE`/`DELETE` of a trashed `p`, or `RESTORE` of a live `p` | no inverse (the server will reject it anyway) |

   A command may return its own `inverse`; then the runner uses it and skips step 2 for that
   command (none of the M1c commands does).
3. `engine.mutate(mutations)`.

`undo()` pops the top undo entry, applies its mutations as a step and pushes the step's inverse
on the redo stack; `redo()` is the mirror image. Because every application recomputes the
inverse from the *current* visible state, a redo after a remote edit does not write stale
values back. Each stack holds at most **100** entries (the oldest is dropped). An entry with no
mutations left after step 2 is not pushed.

**Rejects.** The runner subscribes to `engine.onReject`. It keeps `clientMutId → entry` for
every mutation it sent; when a mutation is rejected, the entry holding that mutation's inverse
(on either stack) is removed, because it no longer describes a real change. Every reject (from
any command, undo or redo) shows an error notice with `rejectMessage(code)` (§4.5).

**Budget:** `run` of a one-mutation command on a store with 10 000 tasks ≤ 1 ms p95 (Vitest
budget test, like `engine.budget.test.ts`).

### 2.4 Commands in M1c

| Id | Title | Shortcut | Kind | `when` |
|---|---|---|---|---|
| `app.undo` | Undo | `mod+z` | runner `undo()` | `canUndo` |
| `app.redo` | Redo | `shift+mod+z` | runner `redo()` | `canRedo` |
| `nav.home` | Go to Inbox | — | effect: `navigate('home')` | route is not home |
| `nav.settings` | Account settings | — | effect: `navigate('settings')` | route is not settings |
| `task.new` | New task | `c` | effect: `focus({kind:'newTask'})` | route is home and Inbox exists |
| `task.create {title}` | Create task | — | data | Inbox exists and the cleaned title is non-empty |
| `task.startRename {id}` | Rename | — | effect: `focus({kind:'taskTitle', id})` | task live |
| `task.rename {id, title}` | Rename task | — | data | task live, cleaned title non-empty and different |
| `task.toggleDone {id}` | Complete / Mark as not done | — | data | task live |
| `task.delete {id}` | Delete task | — | data (`danger`), then notice "Task deleted · Undo" | task live |
| `account.signOut` | Sign out | — | effect (§5.1) | — |
| `account.signOutAll` | Sign out of all devices | — | effect (§5.1) | — |
| `account.changePassword {current, password}` | Change password | — | effect (§5.2) | account has a password |
| `account.link {provider}` | Link {Provider} | — | effect (§5.3) | provider enabled and not linked |
| `account.unlink {provider}` | Unlink {Provider} | — | effect (§5.3) | provider linked |
| `account.requestDelete` | Delete account… | — | effect: `navigate({name:'settings', dialog:'deleteAccount'})` (§5.4) | — |
| `account.sendDeleteCode` | Send code | — | effect (§5.4) | — |
| `account.confirmDelete {code}` | Delete account | — | effect (§5.4) | — |

`task.toggleDone`'s menu title follows the task's state. Titles are English.

### 2.5 Keymap

- Grammar: `[shift+][alt+][mod+]key`, `key` compared with `KeyboardEvent.key` lower-cased (letters)
  or as is (named keys). `mod` is `metaKey` on Apple platforms (`navigator.userAgentData?.platform`
  or `navigator.platform` starting with `Mac`, `iPhone`, `iPad`) and `ctrlKey` elsewhere. A
  shortcut matches only when the modifier set is exactly the one written.
- `app` listens to `keydown` on `window` and calls `commands.handleKey(e)`; a matching, available
  command runs and the event's default is prevented.
- While focus is in a text input (`input`, `textarea`, `select`, `[contenteditable]`) or an open
  dialog/menu: single-key shortcuts are ignored, and `mod+z` / `shift+mod+z` are left to the
  browser (native text undo). No other `mod+` shortcut exists in M1c. **Exception:** an *empty*
  field marked `data-app-undo` (only `NewTaskInput`) lets `mod+z` / `shift+mod+z` through to
  `app.undo` / `app.redo`, so "type a task, `Enter`, `⌘Z`" undoes the create (the field is empty
  after `Enter` and keeps focus).
- `Esc` is not a command in M1c: menus and dialogs close themselves, the settings screen goes
  back (§4.4). Key events with `isComposing` are ignored.
- The keymap is built once from the registry; two commands with the same shortcut throw at
  registration.

### 2.6 Menus

A menu is a list of `{id, args}` entries. `CommandMenu` (widget) shows the available ones
(`commands.available`) with their titles and shortcut hints and calls `commands.run` on select.
Non-command rows (the email header of the account menu) are plain labels.

---

## 3. Model (`lib/model`, layer 3)

### 3.1 Selectors (`model/tasks.svelte.ts`)

- `inboxId(engine)`: the id of the live list with `kind = INBOX` in `engine.listsIn(null)`, or
  `undefined` (before the first bootstrap, or if the snapshot has none).
- `openTasks(engine, listId)`: `engine.tasksIn(listId)` filtered to `!deletedAt`,
  `!parentTaskId`, `status = TODO` (backlog is hidden from the list view, foundation §2.3), in the
  index order (sort key, then id).
- `doneTasks(engine, listId)`: same filter with `status = DONE`, ordered by `completedAt`
  descending, rows **without** `completedAt` first (a task completed on this device has none until
  the server's change arrives: `completed_at` is server-owned), then id.

Each is used inside `$derived` in components; they read only the list's index, never the whole
store.

### 3.2 Mutation builders (`model/task.ts`)

Pure functions returning one `Mutation` each, mirroring the server planner rules
(`planner/task.Normalize`):

| Builder | Mutation |
|---|---|
| `createTask({listId, title, sortKey})` | `CREATE`, id `uuidv7()`, `list_id`, cleaned `title`, `status = TODO`, `priority = 0`, `schedule_kind = NONE`, `sort_key`; mask = exactly those fields |
| `renameTask(task, title)` | `UPDATE`, mask `[title]` |
| `setDone(task, done)` | `UPDATE`, mask `[status]`: `DONE` or `TODO`. `completed_at` is server-owned (a mask naming it is rejected); the server's `Normalize` sets or clears it and the delta brings it back. Undo/redo of a completion therefore gets a new completion time, which is accepted. |
| `trashTask(task)` | `DELETE` (the runner assigns the batch) |

- `cleanTitle(s)`: trims and removes U+0000 (the server rejects NUL). Empty after cleaning →
  `task.create` and `task.rename` are unavailable (nothing happens; an emptied rename shows the
  old title again).
- A new task goes **to the end** of the list: `sortKey = keyBetween(last?.sortKey ?? null, null)`
  (`core/order`), where `last` is the final row of the whole list index (`engine.tasksIn`, done and
  trashed rows included), so it follows every open task and never repeats a key (invariant 6).
  Completing keeps `sort_key`, so "mark as not done" returns a task to its place.
- `clientMutId` is left empty by the builders; the runner fills it (§2.3).

---

## 4. UI

### 4.1 `ui/` (layer 2, data-agnostic)

- `tokens.css`: the CSS variables now in `app/app.css` move here and grow into a small system —
  colors (`--bg`, `--bg-raised`, `--fg`, `--muted`, `--border`, `--accent`, `--danger`), spacing
  scale, radii, font sizes (13/14/16/18 px), z-layers (menu, dialog, toast). Light and dark via
  `prefers-color-scheme`. System font stack (no web font download). `app.css` imports it.
- Primitives (Svelte 5, props in / events out): `Button` (primary, secondary, danger, ghost),
  `IconButton`, `TextInput`, `Checkbox`, `Field` (moved from `features/auth`), `Menu` (anchored or
  at a point, clamped to the viewport; `↑`/`↓`/`Home`/`End` move, `Enter` selects, `Esc` and an
  outside click close; focus returns to the opener), `Dialog` (modal, focus trapped, `Esc`
  closes, focus returns), `ToastHost` (renders a notice list; action button), `Avatar` (initial
  of the email).
- No new dependencies: menus position with plain CSS; `@floating-ui/dom` arrives with the M2
  popover.

### 4.2 `widgets/` (layer 5)

- `CommandMenu`: `Menu` filled from `{id, args}` entries through `Commands` (§2.6).
- `TaskRow`: checkbox (`aria-label` "Complete {title}" / "Mark {title} as not done") →
  `task.toggleDone`; the title is a button that switches to an inline input on click or on
  `focus({kind:'taskTitle'})` — `Enter` or blur → `task.rename`, `Esc` cancels; a delete
  `IconButton` shown on hover/focus → `task.delete`; right-click or `Shift+F10` / the context-menu
  key opens a `CommandMenu` with `task.startRename`, `task.toggleDone`, `task.delete`. Done tasks
  show struck through and muted.
- `NewTaskInput`: a text input "New task" with a `c` hint; `Enter` → `task.create` and clears
  (focus stays for the next task); `Esc` blurs. After a create, the new row is scrolled into view.
  It carries `data-app-undo`, so `⌘Z` in the empty field undoes the last command (§2.5).
- `CodeStep` and the code helpers (`code.ts`) move here from `features/auth`, because
  `features/account` needs them too and features never import each other. The auth error
  messages (`messages.ts`, `messageFor`) move to `commands/messages.ts` next to the new
  `rejectMessage`, because commands format error notices and every layer above can import them.
  Behaviour unchanged (M1b `features/auth` invariants).

### 4.3 `features/` (layer 6)

- **`features/sidebar`** (new) — the right sidebar, fixed 320 px wide: header "Inbox" with the
  open count, `NewTaskInput`, the open `TaskRow`s, then a collapsible "Completed (N)" section
  (collapsed by default; the open/closed state lives in memory for the tab). Before the Inbox
  exists it shows "Syncing…". Exposes `focusNewTask()` / `focusTaskTitle(id)` for `app`'s focus
  port. Long lists are not virtualized in M1c (seam: M2 sidebar).
- **`features/account`** (new) — `AccountMenu` (the avatar button in the top bar; menu: email
  label, `nav.settings`, `account.signOut`, `account.signOutAll`) and `SettingsScreen`
  (`/app/settings`, §5.5).
- **`features/auth`** — unchanged behaviour; imports `Field`, `CodeStep`, `messages`, `code` from
  their new places.

### 4.4 `app/` (layer 7)

- **Layout:** top bar (wordmark left; sync status and `AccountMenu` right), below it the main
  area (empty in M1c, a quiet "Calendar coming soon" placeholder) and `features/sidebar` on the
  right. `/app/settings` replaces the main area and sidebar with `SettingsScreen` under the same
  top bar.
- **Sync status** from `engine.status` and `engine.pending`: "Synced", "Syncing · N pending",
  "Connecting…", "Offline · N pending"; `engine.durable === false` adds a warning title "Changes
  are not saved on this device".
- **Router:** `/app/` (home) and `/app/settings`, `history.pushState` + `popstate`; any other
  `/app/*` path while signed in is replaced by `/app/`. The auth-route handling of M1b stays.
  `Esc` on the settings screen (when no dialog or input has focus) and its "Back" link go home.
- **Wiring:** creates `Commands` per engine (§2.3), implements the UI ports (`confirm` renders a
  `Dialog` and resolves on the button choice, `Esc` = false; `notify` feeds `ToastHost`;
  `focus` calls the sidebar; `navigate` the router), and installs the global `keydown` listener.
- **Link result:** on start, `/app?linked=<provider>` → notice "{Provider} linked" and
  `account.refreshMe()`; `/app?error=<code>` → error notice `messageFor(code)`; the query is
  removed with `history.replaceState`.
- The `window.__tpAccount` hook, `app/e2e.d.ts`, the `VITE_E2E` flag and its `vite.config.ts`
  guard are deleted.

### 4.5 Notices

`Notice = { message: string; tone?: 'info' | 'error'; action?: { label: string; command: CommandId } }`.
Info notices disappear after 5 s, errors after 8 s; at most 3 are visible (the oldest goes).
The action runs its command through `Commands` and dismisses the notice. A notice with an
action is dismissed as soon as any other command runs (or undo/redo is used), so its action
always refers to the step it was shown for.

- `task.delete` → "Task deleted" with action "Undo" (`app.undo`).
- Rejects → `rejectMessage(code)` (English, one sentence per `RejectCode`, a `Record` so a new
  code without a message does not compile; e.g. `DELETED` "That item was deleted on another
  device.", `NOT_FOUND` "That item no longer exists.").
- Account outcomes (§5).

---

## 5. Account commands and settings

### 5.1 Sign out / sign out everywhere

- `account.signOut`: if `account.pendingChanges() > 0`, first `confirm({title: "Sign out?",
  body: "N changes haven't synced yet and will be lost. Wait until “Synced” to keep them.",
  confirmLabel: "Sign out anyway", danger: true})`; false → `{ok: false, error: 'cancelled'}`.
  Then `account.signOut()` (M1b behaviour: local teardown first, API ≤ 5 s).
- `account.signOutAll`: always confirms ("Sign out of all devices?", body adds the unsynced line
  when `pendingChanges() > 0`), then `account.signOutAll()`.

### 5.2 Password

- `account.changePassword {current, password}` → `auth.changePassword`. Errors are returned to
  the form (`invalid_credentials`, `weak_password`, `no_password`, `rate_limited`, `network`, …,
  shown with `messageFor`). Success → notice "Password changed. Other devices were signed out."
  The current session stays (server keeps it).
- An account **without a password** sees no form but a note: "You sign in with {providers}. To
  add a password, sign out and use “Forgot password” on the sign-in screen." (M1b §2.3: reset
  lets an OAuth-only account add a password.) An in-settings reset flow was considered and
  rejected (§8).

### 5.3 Providers

- The settings screen lists the providers the server enables (`auth.providers()`) with their state
  from `me().user.providers`.
- `account.link {provider}`: full-page navigation to `auth.oauthStartUrl(provider, 'link')`
  (pending mutations are already in IndexedDB; the engine flushes on `pagehide`). The result comes
  back as `/app?linked=` / `?error=` (§4.4).
- `account.unlink {provider}`: `confirm` ("Unlink {Provider}?"), then `auth.unlink`. Errors →
  error notice `messageFor(code)` (`last_method` reads "Add a password or link another provider
  first."). Success → notice and `account.refreshMe()`.

### 5.4 Delete account

- `account.requestDelete` navigates to `{name:'settings', dialog:'deleteAccount'}`;
  `SettingsScreen` owns the dialog and opens it for that route (closing it returns to plain
  `settings`). On open the dialog runs `account.sendDeleteCode` (→ `auth.requestDelete()`, code
  mailed; `rate_limited` / `mail_failed` shown in the dialog; "Send a new code" after 60 s runs it
  again). The dialog: "This permanently deletes your account and all its tasks on every device.
  We sent a code to {email}." + `CodeStep` + "Delete forever" (danger).
- `account.confirmDelete {code}` → `account.deleteAccount(code)` (§5.6). `invalid_code` /
  `code_expired` stay in the dialog. Success → the sign-in screen.

### 5.5 Settings screen (`/app/settings`)

Sections: **Email** (read-only) · **Password** (form or the note of §5.2) · **Sign-in methods**
(§5.3) · **Sessions** (`account.signOutAll`) · **Danger zone** (`account.requestDelete`). Data
comes from `account.refreshMe()` when the screen opens; without a network the screen shows
"Account settings need a connection." (account data is server data; invariant 1 covers user data
only — ADR 0004). Every button runs a command; forms pass their fields as command args and await
the `done` promise to show errors.

### 5.6 `model/account` additions

- `refreshMe(): Promise<Result<Me>>` — `auth.me()`; 200 updates the cache (`email`) and returns
  `Me` (so the settings screen has `hasPassword` and `providers`); 401 → `authLost()`.
- `deleteAccount(code): Promise<Result<void>>` — holds the `tp.auth` lock (below; the response
  clears the session cookie, the same cross-tab race as a sign-out) and sets an internal
  `#deleting` flag for the call; the engine keeps running. While `#deleting`, an `authLost()`
  (the server closes this session's socket with `4401` right after the delete commits, usually
  before the HTTP answer) is recorded but not acted on. Then `auth.confirmDelete(code)`:
  - success: stop the engine, wipe IndexedDB, clear `tp.account` and `tp.dataOwner`, `signedOut`
    (no `tp.signOutPending`: the server session is gone);
  - failure (`invalid_code`, `code_expired`, …): nothing changed, the engine and the undo history
    stay; if an `authLost()` was recorded meanwhile (e.g. the delete committed but the answer was
    lost to the network), it is applied now;
  - other tabs see `tp.account` removed and show the sign-in (M1b `storage` handling).
- **Cross-tab sign-out lock.** `signOut()` / `signOutAll()` (and `deleteAccount`) hold the Web Lock `tp.auth`
  (`navigator.locks.request`, exclusive) from before the API call until it settles (≤ 5 s);
  the `start()` retry of an unconfirmed sign-out holds it too. `beforeSignIn()` acquires the
  same lock before its own work, so a sign-in in tab B waits for tab A's pending sign-out and
  A's late `Set-Cookie` can no longer clear B's new cookie. Without `navigator.locks` the M1b
  per-tab behaviour remains. The lock is injectable (`AccountOptions.locks`) for tests.

### 5.7 Known limits

- Deleting the account wipes local data on **this** browser only. Other devices get socket close
  `4401` → `authLost()`: their local data stays until a sign-out or a different user's sign-in
  (the same as any revoked session today). Seam: a distinct close code (`account_deleted`) that
  makes `authLost` wipe.
- A sign-out during a stalled network still leaves the server session alive up to 5 s / until the
  retry (ADR 0003).

---

## 6. Testing and budgets

### 6.1 Vitest

- `commands/invert`: every row of the §2.3 table, including `PURGE → CREATE` with every
  client-settable field in patch and mask and no server-owned field (a done task included), an
  `UPDATE` restoring an unset field, multi-mutation commands (inverses reversed, each against the
  overlay).
- `commands/runner`: `when` false → nothing; one command = one entry; undo then redo restores
  state; fresh `clientMutId` on every application and a fresh batch on every `DELETE`; a remote
  edit between undo and redo is not overwritten by stale values; depth 100; a new command clears
  redo; a reject removes the right entry and notifies; `dispose` unsubscribes. Uses a fake engine
  (visible maps + recorded `mutate` calls + `onReject`) and, for one round trip, the real engine
  from `test/sync-harness.ts`.
- `commands/keymap`: Mac vs other `mod`, exact modifier sets, single keys ignored in inputs,
  `mod+z` in an input not handled, but handled in an empty `data-app-undo` field, `isComposing`
  ignored, duplicate shortcut throws.
- `model`: `inboxId` before/after bootstrap; open/done filters and orders (a done task without
  `completedAt` first); builders (CREATE mask = set fields, `setDone` mask `[status]` only,
  end-of-list sort key); `cleanTitle`.
- `model/account`: `refreshMe` (200, 401); `deleteAccount` (an `authLost` during the call is
  deferred; success stops, wipes and clears both keys; failure keeps the engine and applies a
  deferred `authLost`; holds the lock); the `tp.auth` lock serializes a sign-out and a
  `beforeSignIn` (fake `locks`).
- Notices: an action notice is dismissed when another command runs.
- Account commands: `signOut` with `pending = 0` does not confirm; with `pending > 0` confirms and
  a refusal does nothing; `signOutAll` always confirms; form errors are returned.
- `ui/Menu`, `ui/Dialog`: keyboard navigation, `Esc`, focus return (component tests in the
  client environment).
- **Budgets** (`*.budget.test.ts`, the existing engine budgets and the new runner budget) run in
  their own Vitest project, sequentially and after the rest (`pnpm test:budget`, called by
  `make check-web`), so parallel test load no longer distorts them. Thresholds are unchanged.

### 6.2 Playwright against the real server

The real-server project (today `e2e-auth/`, built without any test-only flag):

- Create several tasks with `c` + typing + `Enter`; rename inline; complete and un-complete; delete
  → "Task deleted · Undo" → Undo brings it back.
- `⌘Z` / `⇧⌘Z` across create, rename, complete, delete; reload keeps the result (IndexedDB) and a
  second tab of the same account shows it through sync.
- Sign out through the account menu; offline (`context.setOffline(true)`) with a new task →
  the confirmation names 1 change; cancel keeps the session.
- Sign out of all devices; change password, then sign in with the new one.
- Delete account with the code from the capture file → sign-in screen, IndexedDB gone, signing in
  fails.
- `/app?linked=github` and `/app?error=oauth_identity_taken` → notice, query removed.
- The M1b auth e2e tests sign out through the UI instead of `window.__tpAccount`.

### 6.3 Budgets

Foundation §12.1 holds. The shell bundle is 57 KB gzip today; M1c should stay well below the
150 KB limit (estimate +15 KB). Interaction → paint for create/toggle/rename stays a single store
change and one row re-render.

---

## 7. Definition of done

- Everything in §2–§5 implemented and covered as in §6; `make check` green.
- [ADR 0004](../adr/0004-command-results.md) accepted and referenced from foundation §6.7 and §8.2.
- `AGENTS.md` updated for `commands`, `model`, `ui`, `widgets`, `features/sidebar` (new),
  `features/account` (new), `features/auth`, `sync` (`rebase` export), `app`; `pnpm layers`
  passes with the new feature directories.
- Root `AGENTS.md` status and `docs/HANDOFF.md` updated (M1 done; next M2).

---

## 8. Rejected alternatives

- **Setting a first password from the settings screen** (owner's decision 2026-11-13: use
  "Forgot password" instead, §5.2). `confirmReset` deletes **all** sessions (including this
  tab's) and creates a new one; the server closes the old sockets with `4401`, and in other tabs
  of the same browser that `4401` triggers `authLost()`, which removes `tp.account` and signs this
  tab out through the `storage` event, although the browser holds a valid new cookie. Doing it
  right needs a "session replaced in this browser" path (stop the engine before the call, and in
  other tabs re-check `me()` before giving up on a `4401`) — not worth it for a rare case.
- **Hand-written inverses per command** and **an operation journal with replay** (brainstorm
  approaches 1 and 3): see ADR 0004.
- **`⌘K` in M1c** and **a selection model in M1c**: kept in M4 (decisions B1, B2).
