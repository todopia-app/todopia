# TPAccount

**What:** The account on the device: `AccountController` (who is signed in; sign in / up / reset; OAuth through
`ASWebAuthenticationSession`; the local-first sign-out; the lost session; account deletion), the signed-out screens
(`AccountFlow`: Sign in, Sign up with the code step, Reset, the provider buttons), the Account section of the settings
screen (`AccountSection`) and the settings screens themselves (`SettingsView`, `Settings/`).

**Layer:** 6 (apps/ios/AGENTS.md).
**May import:** TodopiaKit (TPAuth, TPCore in use), TPDesign, TPPlatform (`KeychainSessionStore.CorruptItem`; the
settings: `Journal`, `JournalEntry`, `BuildInfo`), TPComponents, SwiftUI, AuthenticationServices, Security. The account
flow stays free of the engine, the store and the commands: the shell wires the local-data wipe and the sync engine's
lost-session signal to the controller. **The settings (`Settings/`) are the exception:** they read the store through
`PlannerContext` and run commands, so they also import TPModel, TPCommands and TPComponents' `PlannerContext`.
**Must not import:** other features (TPReminders included: the notification permission comes in through
`SettingsNotifications`), TPAppShell, TPSync directly (the store arrives as a `PlannerContext`).
**Ports:** `apps/android/feature/account` (`AccountController`, `AccountFlow`, `AccountState`, `AccountStores`,
`SignInScreen`, `SignUpScreen`, `ResetScreen`, `CodeStep`, `Form`, `ProviderButtons`, `OAuthRedirects.kt`'s
`NativeRedirect`, `AccountSection`, and `SettingsScreen`, `SettingsAppearance`, `SettingsPreferences`,
`SettingsReminders`, `SettingsControls`, `SettingsDevice`, `SettingsJournal`) and their tests; behind them `web/src/lib/model/account.svelte.ts`,
`web/src/lib/features/auth/**`, `web/src/lib/widgets/CodeStep.svelte`.

| Path | Role |
|---|---|
| `Controller/AccountController.swift` | the state machine; operations return `AuthResult` for the form to show |
| `Controller/AccountState.swift`, `SessionTokenSource.swift` | `AccountState`; the bearer token readable from any thread (`controller.tokens`) |
| `Controller/AsyncGate.swift`, `Offload.swift` | Android's `Mutex` of transitions; `offMain` (Keychain off the main actor), `withTimeout` |
| `Stores/AccountStores.swift` | `PendingSignOutStore`, `DataOwnerStore`, `AccountStores.standard()` / `.inMemory()`, `UserDefaultsDataOwnerStore` |
| `Stores/KeychainPendingSignOutStore.swift` | the unconfirmed sign-outs (bearer tokens) in one Keychain item |
| `OAuth/NativeRedirect.swift` | the https redirect rewritten to the scheme form for `OAuthRedirect.parse` |
| `OAuth/OAuthConfiguration.swift` | `AccountConfiguration` (server URL -> redirect), `WebAuthCallback`, `PendingOAuth` |
| `OAuth/WebAuthSession.swift` | the `WebAuthSession` seam and `SystemWebAuthSession` (`ASWebAuthenticationSession`) |
| `Screens/*` | `AccountFlow` and its screens over view models (`SignInModel`, `SignUpModel`, `ResetModel`, `CodeStepModel`, `AccountSectionModel`, `AccountFlowModel`), `Form` pieces |
| `AccountStrings.swift` | every sentence that is not an `AuthMessages` one (`String(localized:defaultValue:)`, English) |
| `Settings/*` | the settings screens, see "Settings" below |

## The shell's API

```swift
AccountController(api:, sessions:, stores: .standard(), configuration: AccountConfiguration(serverURL:),
                  wipeLocalData: { ... }, webSession: SystemWebAuthSession(), ...)
await controller.start()            // state is known on return; the me() refresh and sign-out retries run behind
await controller.retryStart()       // re-reads a session the Keychain refused to read at start (locked before first unlock)
controller.state                    // @Observable: .loading .signedOut .signedIn(StoredAccount) .sessionLost(StoredAccount)
controller.onStateChange = { ... }  // start / stop the sync engine
controller.tokens.token / .asyncProvider   // the bearer for the engine and PhotosAPI
controller.onSessionLost(token:)    // the engine's 401 / close 4401, with the token its request used; a report about a
                                    // session that is no longer current is ignored. onSessionLost() = the current one
await controller.handleRedirect(url) // an https / scheme redirect that arrived through onOpenURL / a universal link
AccountFlow(controller:)            // under .dopeTheme(_:)
AccountSection(controller:, pendingChanges: { engine.unacknowledgedCount })
```

`retryStart()` is for the shell to call on `UIApplication.protectedDataDidBecomeAvailableNotification` and when the scene
becomes active: a launch before the device's first unlock (a push, a widget, a background refresh) finds the Keychain
locked, `start()` settles signed out with the "saved session could not be read" notice and never runs again. It does
nothing unless that was the last read's failure (not "no item", not a corrupt item, which is cleared), nothing is signed
in, and it clears nothing; a session found shows as at launch and the notice goes.

`wipeLocalData` is "the session ends for good": the shell stops the engine and deletes the database, the attachments'
store and the App Group queues. It runs on every sign-out and deletion, and when a different user signs in over another
user's data; never when a session is merely lost.

## Settings

`SettingsView` is a scrolling page of titled groups on the theme's card — Appearance, Calendar, Tasks, Reminders (the
notification permission, the two default lists, the all-day zone), Completion, Widgets and lock screen (how-to text: iOS
has no API that adds a widget or a control), Account (`AccountSection`, while signed in), About (build, the error
journal, the AI assistants page and the policy links the shell configured). It sits in the shell's
`NavigationStack` (it pushes the journal) under `.dopeTheme(_:)`. Calendar holds Hide the night (spec 2026-11-30 §7): "Hide night hours" (`calendar.toggleNight`) and
From / To menus of every quarter hour (`calendar.nightHours`, both ends in one step); a choice breaking the range rule
(`validNight`) is refused with the rule's text under From (`SettingsModel.nightRefused`) and saves nothing.

```swift
SettingsView(context: PlannerContext, account: AccountController, pendingChanges: { engine.unacknowledgedCount },
             notifications: any SettingsNotifications, journal: any SettingsJournal,
             about: SettingsAbout(build: .current, privacyPolicy: URL?, termsOfService: URL?,
                                aiAssistants: URL?),   // todopia.app/ai
             systemIsDark: { window.traitCollection.userInterfaceStyle == .dark },
             previewSound: { voice in sound.preview(voice) })  // TPComponents' CompletionSound; the default plays nothing
```

| File | Role |
|---|---|
| `SettingsModel` | `@Observable`: what every row shows and runs. Reads `preferences(reader.settings, locale)` after reading `revisions.settings`, so a view recomputes when the row changes; writes only `SettingsCommands.*` through `context.run`. "Time format" offers 24-hour / 12-hour, 24-hour on an unset row (no Device default since owner 2026-12-15, the web's) |
| `SettingsPorts` | `SettingsNotifications` (the shell adapts `Reminders`), `SettingsJournal` (`Journal` conforms), `SettingsAbout` |
| `SettingsControls` | `SettingsGroup`, `SettingsRow` (control beside the label, under it when it does not fit), `SwitchRow` + `DopeSwitchStyle`, `SegmentedChoice`, `ChoiceMenu` |
| `SettingsAppearance`, `SettingsPreferences`, `SettingsReminders`, `SettingsDevice` | the groups (Appearance holds `ThemeSwatch` and `AppIconSwatch`) |
| `SettingsJournal` | `JournalModel`, `ErrorJournalView` (list, Copy all, Clear after a question), `JournalReportView` |
| `ReminderLabels`, `SettingsStrings` | the web's `reminderLabel` and every sentence (`String(localized:defaultValue:)`) |

**Invariants.** Every control is a settings command (root invariant 2); a preference is no undo step (ADR 0011) and the
commands already say so. While the row has not arrived (`isLoaded` false) the page says so and every group is disabled
(the commands are unavailable too). The theme grid marks `resolveTheme` of the choice: one tile in Single theme, the
light and the dark pick in Match system (a pick in Single theme also switches to Match system: the command does it).

**Non-obvious facts.**
- **App icon** (Appearance, app icons spec 2026-11-29 §4): three tiles, Minimal (`plastic`) / Realistic / Standard, each showing the
  icon `appIconName` gives the chosen theme (the Single theme, or Match system's light pick); a choice runs
  `settings.appIcon` (no undo step) and the shell changes the Home Screen icon (`AppIconApplier`). The pictures are the
  app catalog's `AppIconPreviews/AppIconPreview-<name>` image sets (56 pt, @2x / @3x, `appIconPreviewName`): an app icon
  set cannot be read as an image. A host without them (the SwiftPM test bundle) draws the tile's ground only.
- **Weekly report e-mail** (an "E-mail" group on the Reminders page, as web and Android): a switch running
  `settings.weeklyReport` (the row's `weekly_report_off` inverted, on by default; no undo step).
- The web's "Delete tasks with" (the synced `delete_needs_mod`) has no row in the Completion group: iOS binds no bare
  key to delete a selected task.
- `TPModel` and `TPDesign` both export `ThemeChoice` and `ThemeScheme`; the settings code qualifies the TPDesign ones.
- The segmented control and the switch are drawn by the theme (control corner, `primary` track), not `UISegmentedControl`
  / the system switch: a native segmented control does not report a tap on the chosen segment (choosing the current
  completion sound plays it again), and a white-highlight theme (OLED) needs a knob that shows. They keep the system's
  semantics: the switch is a toggle button with an on / off value, a segment a button that is selected or not.
- The permission is asked here in two places only: "Allow" (`notDetermined`) and the first default reminder added while it
  is `notDetermined` (the web's R21); the shell also asks once when the signed-in screen first shows (TPReminders' `askAtStart`). A denied permission shows "Open Settings" with the system's address.
- `SettingsJournal.entries()` is `async` and nonisolated, so the disk read leaves the main actor; `JournalEntry` has no
  public initialiser, so tests write a real `Journal` in a temporary directory.
- **Completion sound under a theme with its own voice** (every theme but Default Light / Dark; owner 2026-11-28): the
  control shows Theme and Off, not Bubble / Glass / Off, because the theme's voice replaces Bubble and Glass (the web's
  `cueSound`; `completionVoice` in TPComponents) and the owner could not see it. Theme keeps the stored Bubble or Glass
  (Bubble after Off; `CompletionSound` has no theme value, no proto change); the hint names the theme; choosing plays
  what a completion will play (the theme's voice). The Defaults keep Bubble / Glass / Off.
- Celebrations are in Completion only (the task listed them under Calendar too; one switch, one place, as Android).
- iOS has no exact-alarm permission and no Quick Settings tile, so Android's exact-alarm row and tile row are not here;
  the ongoing "New task" notification and "capture without unlocking" are not iOS capture surfaces either.

## Invariants

- **`state` is an observable main-actor value.** `start()` shows a stored account as `.signedIn` at once, with no network;
  `me()` confirms it in the background (a 401 is `.sessionLost`, any other failure keeps working offline). `SessionStore`
  and the pending store are synchronous and may block: they are only called through `offMain`.
- **Sign-out is local-first (ADR 0003):** record the unconfirmed call (kind and token) -> wipe -> clear the session ->
  `.signedOut` -> only then call the server (5 s cap). A call that did not land stays recorded and is repeated at the next
  `start()`; a record still next to a stored session means the process died mid-way, so the local part is finished first.
  No shared cookie, so a repeated call can never end a newer session and a sign-in never waits for it. A 401 answer, a
  success and a non-retryable refusal remove the record. A record that cannot be kept (Keychain failure) is reported and the
  sign-out goes on.
- **A lost session keeps the local data**; the owner record stays. The same user signing in resumes; a different user wipes
  first (`DataOwnerStore`, the web's `tp.dataOwner`). A failed wipe makes the owner `unknownOwner`, so the next sign-in wipes.
- **Operations that change who is signed in run in tasks of the controller's own** (`inScope`), so a screen leaving
  mid-call cannot lose a session the server already issued; they are serialised by `AsyncGate`. Calls that change nothing
  (`providers`, `signUp`, `requestReset`, `requestDeletion`) run in the caller's task and throw `CancellationError` only.
- **Failures are seams, not silence:** a store failure is reported through `Faults` (`account.restore`,
  `account.session.save` / `.clear`, `account.signout.record` / `.remove`, `account.wipe`). A session the device cannot
  store fails the sign-in (`.unknown(code: "session_store")`, "Something went wrong") and ends that session on the server.
  A Keychain read failure at launch is signed out plus a notice (it never clears a session it merely failed to read; only
  `CorruptItem` does); `retryStart()` reads it again when the failure may have been the locked Keychain.
- **A loss report names its session:** `onSessionLost(token:)` is ignored unless that token is the signed-in one (checked
  at the call and again inside the gate), so a 401 that travelled while the user signed out and in again cannot mark the
  newer session lost.
- **Deletion:** a `.sessionLost` reported while `confirmDeletion` runs (the server closes the socket as the delete commits)
  is held back; success wipes and signs out with no sign-out call, failure applies the held loss.
- **Tokens, verifiers, codes never appear in `description`, `debugDescription` or a mirror** (`PendingSignOut`,
  `PendingOAuth`, `StoredAccount`).
- **Screens:** TPDesign tokens only, English via `AccountStrings`, `AuthMessages` for failures; loading is a spinner on the
  pressed button (the only thing that refuses input). The first field is focused (`defaultFocus`), the return key moves
  focus (Next) or submits (Done), Show / Hide keeps the focus, Dynamic Type through `dopeText`, errors are announced.
  Content types: sign-in and sign-up email `.username` (with `.password` / `.newPassword`, so iCloud Keychain offers and
  saves the pair; `.emailAddress` does not tie a field to a saved credential), reset email `.emailAddress`, the code
  `.oneTimeCode` on a number pad. The code field keeps ASCII digits (a pasted `123 456` becomes `123456`); the sixth digit
  submits once per code unless the step also asks for a password or is destructive (deletion).

## OAuth on iOS

- `signInWithProvider` makes a fresh PKCE pair, keeps the verifier **in memory** (10 minutes), and opens
  `AuthAPI.oauthStartURL` in an `ASWebAuthenticationSession`. Android persists the verifier because its Custom Tab can outlive
  the process; the iOS session returns to the process that started it (or dies with it), so nothing needs to outlive it.
- **The callback:** production (an `https` server URL without a port) waits for `.https(host:, path: "/api/auth/oauth/native")`
  (iOS 17.4+; the app's associated domain, ADR 0044 / 0047); development (`http://127.0.0.1:8180`) waits for the custom scheme
  `com.todopia.app`. When the redirect is https and the system is older than 17.4 the provider buttons are replaced by a line
  that says email sign-in is available (`ProviderSection.needsNewerSystem`). `AccountConfiguration(serverURL:redirect:)`
  overrides the derivation.
- `NativeRedirect.parse` rewrites an https URL on the configured host with the exact path, no port, no user info to the scheme
  form (`TPAuth.OAuthRedirect.parse` reads only that form); any other https URL is not ours. A URL the sheet returned that is
  not ours is a failure notice and ends the flow; a URL that arrives from anywhere else (`handleRedirect`) and is not ours,
  or arrives with no flow in progress, is ignored and does not consume the flow. A redirect works once.
- **`prefersEphemeralWebBrowserSession = true`:** no cookies are shared with Safari or an earlier sign-in, so the provider
  always asks which account to use (the server also asks for the account chooser, ADR 0044: a flow someone else started never
  completes silently as whoever Safari is signed in as), nothing of the provider's session stays after the sheet closes, and
  the system's "wants to use ... to sign in" alert (shown only for sessions that share cookies) does not appear. The cost: the
  provider's password is typed (or filled) each time.
- The sheet's own redirect that finds no flow left (an external redirect consumed it while the sheet was open) is the
  failure notice, unless that redirect signed in.
- Closing the sheet changes nothing and says nothing; a sheet that cannot start or errors says "Signing in with that provider
  failed". The anchor is the foreground scene's key window.

## Non-obvious facts

- **A confirmation dialog's button moves the panel synchronously.** SwiftUI runs the button's action and then the dialog's
  dismissal (the `isPresented` binding's setter with `false`) in the same tap, before a `Task` the action started has run.
  The section's buttons therefore call `beginDeleting()` / `beginSignOut()` / `beginSignOutEverywhere()` (they set the next
  panel and start the work), and the setter is `dialogDismissed(_:)`, Cancel only while the panel is still that dialog's.
  A view that starts a `Task` and moves the panel inside it has its own choice cancelled by its own dismissal.
- **Keychain survives an uninstall.** After a reinstall the Keychain still holds the session while the database and the
  defaults are gone: the controller starts signed in with an empty store and the sync engine re-bootstraps. That is
  intended; a shell that wants a clean slate on first launch after an install clears the `SessionStore` itself.
- Pending sign-outs are Keychain items, not defaults (Android's prefs are private and excluded from backups; a plist is in
  iCloud / iTunes backups). The data owner is a user id in the standard defaults (no secret; a restored backup that brings it
  without the database, which is excluded from backups, is harmless).
- `SessionTokenSource` is updated inside `setState`, the one place the state changes, so the engine never reads a token of a
  state the UI has left.
- The Kotlin `AccountController` tests' threading (Robolectric, latches) becomes `Fixture` (a fake `HTTPTransport`, recording
  stores, `FixedClock`, a counted wipe) and `await controller.settle()` for the background refresh / sign-out tasks.

## Tests

`cd apps/ios/TodopiaUI && xcodebuild test -scheme TodopiaUI-Package -destination 'platform=iOS Simulator,name=iPhone 17'
-only-testing:TPAccountTests -derivedDataPath ../build/dd-account -quiet`. Controller, OAuth (a fake `WebAuthSession`),
`NativeRedirect`, stores, gate and timeout; the screens' rules on their models (`CodeStepModelTests`, `FormModelsTests`,
`AccountSectionModelTests`); `Settings*Tests` (the model over the real `StorePlannerReader`, `StoreRevisions` and `Runner` with a store applying
mutations by rebase: `SettingsModelTests`, `SettingsThemeTests`, `SettingsRemindersTests`, `SettingsJournalTests`;
`SettingsViewTests` hosts the page at every text size). `AccountViewsTests` hosts the screens in a window and reads the `UITextField`s the system sees
(content types, keyboards, return keys), lays every screen out at the smallest and the largest Dynamic Type and renders
themes. `KeychainPendingSignOutStoreTests` skip in the unsigned SwiftPM test host (no Keychain entitlement) and run in the
app-hosted tests; the same code was exercised on macOS.
