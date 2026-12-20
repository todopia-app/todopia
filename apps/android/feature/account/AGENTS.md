# :feature:account

**What:** The account on the device: `AccountController` (who is signed in, sign-in / sign-up / reset / OAuth, the
local-first sign-out, the lost session, account deletion), the signed-out screens (`AccountFlow`: Sign in, Sign up with
the code step, Reset, the provider buttons), the OAuth redirect (`OAuthRedirectActivity`, `OAuthRedirects`,
`NativeRedirect`, Custom Tabs), the settings screen's Account section (`AccountSection`) and the settings screen itself
(`SettingsScreen`, which hosts it).

**Layer:** 6 (apps/android/layering.gradle.kts).
**May import:** `:auth` (`api`: its types are in this module's API), `:components` (and through it `:ui`, `:commands`,
`:model`; **only the settings screen's files, `Settings*.kt`, use them**), androidx core / browser / activity-compose /
lifecycle-compose, coroutines. The account flow (`AccountController`, the signed-out screens, `AccountSection`) stays free of
the engine, the store and the commands: the app wires the local-data wipe and the sync engine's lost-session signal to the
controller.
**Must not import:** other features, `:app`, and `:components` / `:commands` / `:model` from anywhere but `Settings*.kt`.
**Ports:** `web/src/lib/model/account.svelte.ts` (the controller), `web/src/lib/features/auth/**` (the screens),
`web/src/lib/widgets/CodeStep.svelte`, the account section of `web/src/lib/features/account/SettingsScreen.svelte` and
`DeleteAccountDialog.svelte`, `signOut` / `signOutAll` of `web/src/lib/commands/questions.ts`; the settings screen:
`SettingsScreen.svelte`, `AppearanceSection`, `CalendarSection`, `TasksSection`, `RemindersSettings`, `Group` / `Row` /
`Switch`, `widgets/ThemePicker.svelte`, `ui/themes/tiles.ts`.

| File | Role |
|---|---|
| `AccountState.kt` | `AccountState` (Loading, SignedOut, SignedIn, SessionLost), `AccountEvent.Notice` |
| `AccountController.kt` | the state machine; operations return `AuthResult` for the form to show |
| `AccountStores.kt` | `PendingSignOutStore`, `PendingOAuthStore`, `DataOwnerStore` and `PrefsAccountStores` (one prefs file, `account_flow`) |
| `OAuthRedirects.kt` | the process-wide hand-off (`OAuthRedirects.deliver` -> `redirects`), `NativeRedirect.parse` (App Link and scheme forms) |
| `OAuthRedirectActivity.kt`, `CustomTabs.kt` | the redirect receiver (finishes at once), `openCustomTab` |
| `AccountFlow.kt`, `SignInScreen.kt`, `SignUpScreen.kt`, `ResetScreen.kt`, `CodeStep.kt`, `ProviderButtons.kt`, `Form.kt` | the signed-out screens and their shared pieces |
| `LegalLinks.kt` | `LegalPages` (the production privacy, terms and /ai URLs) and the "Privacy · Terms" line under the sign-in and sign-up forms |
| `AccountSection.kt` | email, Sign out, Sign out everywhere, Delete account (confirm -> mailed code -> Delete forever) as rows of the Account group; a question or the code step takes the action rows' place |
| `SettingsScreen.kt` | `SettingsScreen`, `SettingsActions`, `SettingsDevice`; `SettingsBody` (the same with the sound preview injected): the top bar (the page's name, a back arrow on pages and, when `showBackOnHub`, on the hub) over the hub or one page, a short slide between them |
| `SettingsHub.kt` | `SettingsPage` (the pages in the hub's order, each with its title) and the hub (android settings 2026-12-02): a `NavRow` per page with its icon and value — the theme's name or Match system, Reminders' Off while notifications are not allowed, the email (no Account row signed out), the version |
| `SettingsControls.kt` | `SettingsGroup` (its title optional: a page's first group has none, the page's title names it; a later group is titled only when its rows share a heading of their own, as Tasks' "Show in the lists" and Reminders' "Default reminders"), `NavRow` (icon, label, muted value, chevron; one button named "label, value"; at a large font the label and the value share the row by `navRowSplit`, each ellipsized), `SettingsRow` (adaptive: the control beside or under the text), `SwitchRow` (the whole row is the switch), `ActionRow`, `Segmented`, `ChoiceChip` (a menu trigger; a `Choice` may carry a hint), `hintStyle` |
| `SettingsAppearance.kt` | the Appearance page: Match system / Single theme and a tile for each theme in its own tokens, in a grid that fills the width, the App icon row; a second group with App language and Photos in the task list |
| `SettingsAppIcon.kt` | the App icon row (app icons spec 2026-11-29 §4, §5 "Android"): Minimal (`plastic`) / Realistic / Standard tiles over the launcher icon's device choice (`LauncherIconState`, `SettingsDevice.launcherIcon`; not the synced `app_icon`), each the chosen theme's icon (`appIconName`) drawn from the app's mipmap (`AppIconArt`, `SettingsDevice.appIcons`) as the platform draws an adaptive icon (the device's mask; decoded off the main thread), the chosen one in the theme tiles' ring; `asksBeforeIconChange` (pure: ask or not) and the "Change the app icon?" dialog |
| `SettingsPreferences.kt` | the Calendar page; the Tasks page (Title case, Completion sound, Celebrations; the web's "Delete tasks with" has no row: Android binds no key to delete a task; "Show in the lists": completed tasks, completed subtasks, notes — the web's Tasks section); `SidebarCoversRow` ("Photos in the task list", on Appearance as on the web); Calendar's "Hide night hours" switch and its From / To (hide the night, spec 2026-11-30 §7: every quarter hour, `calendar.nightHours` with both ends; the rule said under the rows; a time that would break `validNight` moves the other end keeping the length, `nightWithStart` / `nightWithEnd`, its menu row naming where) |
| `SettingsReminders.kt` | Reminders (the permission rows) and Default reminders (the two lists, the all-day zone) and the E-mail group ("Weekly report e-mail", `settings.weeklyReport`, on by default, stored as `weekly_report_off`; retention e-mail spec 2026-12-11); `PermissionState`, `ReminderPermissions` |
| `SettingsLanguage.kt` | App language (owner 2026-11-25; a row of Appearance since 2026-12-02, `LanguageRow`): `LanguageState` (available on Android 13+ only, the chosen tag or `""` for the system's, the shipped tags), a menu of the system's and each language named in itself; not synced, the app sets it through `SettingsActions.setLanguage` |
| `SettingsDevice.kt` | Lock screen and widgets (`CaptureSettingsState`), About (the version, "AI assistants" — opens todopia.app/ai, the page that explains connecting Claude, ChatGPT and the rest, "Privacy policy", "Terms of service", "Error journal") |
| `SettingsJournal.kt` | the error journal screen (reliability spec §C): `ErrorJournalScreen(journal, onBack, zone, locale)`, `ErrorJournal` (the app's: `entries()`, `clear()`, off the main thread), `JournalEntry`; newest first, a row expands to the whole report, Copy all (the platform `ClipboardManager`), Clear |

## Invariants

- See apps/android/AGENTS.md (main-thread store, commands only, the UI never waits on the network).
- **`AccountState` is a main-thread state flow.** `start()` shows a stored account as `SignedIn` at once, with no network;
  `me()` confirms it in the background (a 401 is `SessionLost`, any other failure keeps working offline). Session store
  and prefs calls run on `io` (default `Dispatchers.IO`), never on the main thread.
- **Sign-out is local-first (ADR 0003):** record the unconfirmed call (kind and token) -> wipe the local data -> clear the
  session -> `SignedOut` -> only then call the server (5 s cap). A call that did not land stays recorded and is repeated at
  the next `start()` (and a record still next to a stored session means the process died mid-way: the local part is
  finished first). Unlike the web there is no shared cookie, so a repeated call can never end a newer session: a sign-in
  does not wait for it and does not drop it. A 401 answer, a success and a non-transient refusal remove the record.
- **A lost session keeps the local data** (`SessionLost`; the stored session is cleared, the owner record stays). The same
  user signing in resumes; a **different user wipes first** (the data owner is `DataOwnerStore`, the web's `tp.dataOwner`:
  set at every sign-in, kept across a lost session and a restart, cleared only once the data is gone). A failed wipe makes
  the owner `unknown` (`UNKNOWN_OWNER`), so the next sign-in wipes again.
- **Operations that change who is signed in run in the controller's scope** (`inScope`), so a screen leaving the
  composition mid-call cannot lose a session the server already issued. Transitions are serialized by one mutex.
- **OAuth:** `startOAuth` keeps a fresh PKCE verifier with a timestamp (10 minutes); `completeOAuth` accepts a redirect only
  while a verifier is held, takes it (so a redirect works once), and turns an `?error=`, an expiry and a refused exchange
  into an `AccountEvent.Notice`. An unrelated URI neither completes nor consumes the flow. Tokens, verifiers and codes never
  appear in `toString()`.
- **Account deletion:** a `SessionLost` reported while `confirmDeletion` runs (the server closes the socket as the delete
  commits) is held back; success wipes and signs out without a sign-out call, failure applies the held loss.
- **Screens use `:ui` only** (tokens, `Text`, `DopeTextField`, `GhostChip`, `pressable`) and the web's wording; error
  sentences are `AuthMessages` (English: `:auth` has no localisation), the rest is `values/` and `values-ru/`. Loading is a
  spinner on the pressed button, which is the only thing disabled; fields and links stay usable.
- **Keyboard:** the first field is focused; IME actions move focus (Next) or submit (Done); fields carry autofill content
  types (email, password, new password, one-time code); the page is inside `safeDrawingPadding` and scrolls above the IME.
  The code field keeps digits only (a pasted `123 456` becomes `123456`) and the sixth digit submits once per code, except
  where the step also asks for a password or is destructive (deletion).

## Non-obvious facts

- **The redirect has two forms.** Production: the verified App Link `https://todopia.app/api/auth/oauth/native`
  (`android:autoVerify`, in `src/main/AndroidManifest.xml`; the server serves `/.well-known/assetlinks.json` from
  `TP_ANDROID_APP_LINKS`). Development only: `com.todopia.app:/oauth` (`src/debug/AndroidManifest.xml`; any app can claim
  a custom scheme, RFC 8252 section 8.1). `OAuthRedirect.parse` of `:auth` reads the scheme form only (it rejects a URI with
  an authority), so `NativeRedirect.parse` rewrites an App Link on the right host, no port, no user info and the exact
  path to the scheme form and calls it. `NativeRedirectTest` keeps the manifests and the constants equal.
- `OAuthRedirects` is a channel, not a replaying shared flow: a redirect that starts the process waits for the controller
  and is delivered once. `OAuthRedirectActivity` (translucent, `singleTask`, `noHistory`) delivers the URI and starts the
  launcher activity with clear-top + single-top, which also closes the Custom Tab above it.
- A Custom Tab without a provider is a plain `VIEW`; `openCustomTab` returns false only when nothing can open the URL.
- Google Play requires the privacy policy inside the app as well as on the listing (2026-12-02): the sign-in and sign-up
  link it and the terms through `AccountFlow`'s `openBrowser` (no browser → the notice "No browser was found to open
  the page."), Settings → About through `SettingsActions.openPage`. The pages are always `https://todopia.app/…`, even
  in a debug build that talks to a local server.
- `DopeTextField` has no knob for the secure field's obfuscation, so Show / Hide swaps `BasicSecureTextField` and
  `BasicTextField` over the same `TextFieldState` and gives the focus back.
- The sign-up password stays in memory (not saved across recreation) so "Send a new code" can repeat the request.
- Resend cooldown: 60 s after a code was sent (the server mails one a minute per address), longer after a `Retry-After`.
- `AccountSection` asks before Sign out only when `pendingChanges()` (the sync engine's unacknowledged mutations, passed by the
  app) or `queuedCaptures()` (lock-screen captures still in the queue, e.g. held while editing is paused, billing spec §5.4;
  a suspend call the app answers from the IO thread) is above zero, naming each — or null (a queue that could not be
  read: "Captures saved on this phone may not have been added yet and would be lost."); Sign out everywhere always asks, naming the same unsynced changes and queued captures after "You will be signed out on
  every device, and AI assistants will be disconnected." (`signOutEverywhereNamesQueuedCaptures`); Delete
  asks, mails the code, then asks for it.
- The logo is a 192 px copy of `docs/design/brand/logo.webp` (6 KB, `res/drawable-nodpi/account_logo.webp`).
- KDoc must not contain `/*` (a nested comment in Kotlin).

## Tests

JVM + Robolectric (`./gradlew :feature:account:testDebugUnitTest`, SDK 36, `robolectric.properties`). The server is a fake
OkHttp `Interceptor` (`FakeServer`: no sockets) under the real `AuthApi`; `AccountFixture` holds the controller's fakes
(in-memory stores, a movable clock, a counted wipe) and logs every step in order, which is how the local-first order and
"wipe before the new session is stored" are asserted. Compose tests find fields by their accessible name, buttons by text
plus click action, messages by text, on a tall window (`TALL_WINDOW`) so no test scrolls. Not covered on the JVM: a real
Custom Tab, App Link verification and the IME (the emulator).

## The settings screen

```kotlin
@Composable fun SettingsScreen(planner: State<PlannerSnapshot>, runner: Runner, account: AccountController,
    actions: SettingsActions, modifier: Modifier = Modifier, device: SettingsDevice = SettingsDevice(),
    page: SettingsPage? = null, onPage: (SettingsPage?) -> Unit = {}, showBackOnHub: Boolean = true)
enum class SettingsPage { Appearance, Calendar, Tasks, Reminders, LockScreen, Account, About }   // null: the hub
interface SettingsActions { back(); requestAddTile(); setCaptureNotification(Boolean); setCaptureWithoutUnlocking(Boolean);
    requestExactAlarms(); requestNotifications(); pendingChanges(): Int = 0; suspend queuedCaptures(): Int = 0;
    openErrorJournal() = Unit;
    setLanguage(String) = Unit; setLauncherIcon(AppIconChoice) = Unit }
data class SettingsDevice(capture: CaptureSettingsState, reminders: ReminderPermissions, version: String,
    language: LanguageState, appIcons: AppIconArt = AppIconArt.None, launcherIcon: LauncherIconState = LauncherIconState())
```

- **A hub and pages** (android settings 2026-12-02, docs/specs/2026-12-02-android-settings-design.md): the open page
  is the caller's (`:app`'s `ShellNavigation.settingsPage`, kept across re-creation, so a new app language returns to
  Appearance); a hub row and a page's Back call `onPage`, Back on the hub calls `actions.back()`. An Account page left
  by a sign-out shows the hub.
- **Every preference is one settings command through the runner** (`settings.theme / themeMatchSystem / themeLight /
  themeDark / weekStart / timeFormat / defaultDuration / titleCase / completionSound / celebrations / weeklyReport / defaultReminders /
  timeZone`, `calendar.toggleWeekends / dayProgressDays`, `sidebar.toggleCompleted / toggleNotes /
  toggleCompletedSubtasks`): no undo step (ADR 0011). The Tasks group's "Hide completed subtasks" (off by default: a
  parent's closed subtasks stay under it on the Tasks screen) is the web's "Completed subtasks" switch turned into the
  group's hide wording. A switch of a toggle command (`toggleWeekends`, `toggleCompleted`, `toggleNotes`,
  `toggleCompletedSubtasks`) runs it only when its new value differs
  from the preference, as the web does. The screen reads the preferences from the snapshot and never keeps its own copy.
  "Time format" is two segments, 24-hour / 12-hour, 24-hour selected on an unset row (no Locale default since owner
  2026-12-15, the web's).
- **While the user's settings row has not arrived** (`reader.settings == null`) the controls show the defaults, disabled, with a
  note, as the web's.
- **What only the platform can do is `SettingsActions`; what it currently is comes in as `SettingsDevice`** (the app
  re-passes it after the system's permission screens). A permission row shows "Allow" only when `NOT_GRANTED`; the tile
  row only when `CaptureSettingsState.addTileAvailable` (API 33+). A default reminder added while notifications are
  `NOT_GRANTED` also calls `requestNotifications` (the web turns them on in the same click, R21): the command runs `quiet`.
- **Appearance:** the mode control switches between `themeMatchSystem` and `theme` (the theme on screen: the system's
  scheme decides); in Match system a tile runs `themeLight` / `themeDark`, in Single theme `theme`. The command
  environment's `themeScheme` (the app passes the catalogue) decides what a pick is valid for. A tile is drawn from its own
  theme's tokens (page, card, brand, pink / blue / green inks), never the current theme's.
- **Layout (settings polish 2026-11-23, the owner's phone):** groups are the web's `Group.svelte`: a title above, the
  rows on the theme's card with no outline, a groove of the page's ground between rows (`RowDivider`), the card clipped
  to `shapes.lg`. A `SettingsRow` is 52 dp at least, 16 dp from the card's sides; its control sits beside the label when
  the label fits on one line next to it (a `fill` control, the segmented ones, also needs its hint to fit), else under
  the text (a segmented control then fills the row); a switch never goes under (`stack = false`). `Segmented` gives each
  segment its text's width and shares any extra equally (the web's raised segment: the page's ground and a hairline). The
  theme grid is a `Layout` (no subcomposition): as many columns of at least 100 dp as fit, never fewer than two (three
  at ~411 dp); the chosen tile has the web's ring (brand, a hairline of the ground inside) and a check by its name. The
  default reminders are their own group: a row per kind with "Add" (named "Add reminder to <full title>"), a row per
  reminder with its remove button. Sizes here are layout, not tokens; colours, corners and fonts are the theme's.
- **App icon** (app icons spec §5 "Android"): the row shows the launcher icon's **device choice**
  (`SettingsDevice.launcherIcon.style`, Standard until the user picks one), never the synced `app_icon` (the web's and
  iOS's), and a choice is `SettingsActions.setLauncherIcon`, not `settings.appIcon` (no synced write). A tile that is not
  the current style asks first whenever its icon is not the launcher entry enabled now (`applied`,
  `asksBeforeIconChange`): one question on every launcher, "Change the app icon?" with the launcher warning and "If it
  disappears, add it back from All apps.", Cancel and Change (saves the choice); Cancel, a tap outside and back change
  nothing. The dialog is the account feature's own, in the look of `:feature:tasks`' `ConfirmDialog` (popover,
  `shapes.xl`, a hairline; Change a selected chip, not the red ink: nothing is destroyed). The mipmaps are `:app`'s
  resources, so the app passes `AppIconArt` (an icon name → its mipmap) in `SettingsDevice.appIcons`; `AppIconArt.None`
  (tests, previews) draws empty tiles. Compose's `painterResource` cannot load an adaptive icon: `LauncherIcon` draws
  the `Drawable` into the canvas. The hint says the choice is this device's and the icon changes once the user leaves
  the app (`AppIconSwitcher`). Tests: `IconQuestionTest`, `SettingsScreenTest` (the tiles, no question when the entry
  stays, the question and Change, Cancel).
- **Completion sound:** choosing one (even the current) plays it through `:ui`'s `CompletionSound` (the command's
  `PreviewSound`; the chosen Bubble or Glass, never the theme's voice, as on the web), which `SettingsScreen` creates
  with the context and releases; `SettingsBody` takes the preview as a parameter for tests.
- **Callable references to local functions are stale under Compose's strong skipping** (`::choose` captured the old mode in
  the theme tiles): pass lambdas that call the local function, or reference a method of a stable object.
- **About → "Error journal"** (every build) is `openErrorJournal`: the app pushes its journal overlay
  (`ErrorJournalScreen`, same header and card look as the settings). The journal's data is the app's (`:app`
  `journal/`); the screen reads it once on open and after Clear. `SettingsJournalTest`.
- The Account group shows only while signed in (`AccountSection` is empty otherwise).
- **Covers** (list covers spec §4.5): the Tasks group's last row, "Covers" (Photo / Thumbnail, `settings.sidebarCovers`,
  the web's "Sidebar covers"; the Tasks screen is the sidebar's port).
- Not here: the web's motto, cursor size and Storage / Password / Providers sections (not in the Android v1 spec), per-device
  "scheduled tasks" and day-progress visibility (the Android client keeps no device view state for them), the try-on.

Tests: `SettingsLayoutTest` asserts where a row puts its control and how many tiles share a line, as relations, under
`@GraphicsMode(NATIVE)` (the legacy graphics mode measures text with made-up widths, so a layout that depends on text
width cannot be tested there). `SettingsScreenTest` runs the screen over `SettingsStore` (the runner's mutations applied by the sync layer's pure
rebase to the settings row) and the `AccountFixture`'s controller; it asserts the settings row after each action.

- **Sign-up after process death**: `codeSent` is saved but the password never is, so a restored code step would resend an empty
  password: the form comes back instead (`SignUpScreen`).
