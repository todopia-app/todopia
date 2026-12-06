# TPPlatform

**What:** The iOS platform seams of the client: the implementations, on Apple's frameworks, of the protocols the pure
TodopiaKit modules declare, and the system services the shell drives (background tasks, the launch time).

**Layer:** 2 of TodopiaUI (apps/ios/AGENTS.md).
**May import:** TPCore, TPShared, TPSync, TPAuth, Foundation, Security and the other system frameworks a seam needs
(UIKit, BackgroundTasks, MetricKit, Darwin).
**Must not import:** TPModel, TPCommands, TPDesign, TPComponents, any feature, TPAppShell, any third-party package.

## KeychainSessionStore

Port of `apps/android/app/src/main/kotlin/com/todopia/app/wiring/PrefsSessionStore.kt`.

- **One item:** `kSecClassGenericPassword`, service `com.todopia.app.session` (`KeychainSessionStore.defaultService`),
  account `account`; its data is the whole `StoredAccount` as JSON with Android's preference keys (`token`, `user_id`,
  `workspace_id`, `email`; a missing `email` loads as `""`). One item because the Keychain has no transaction across
  items and the token must never be read with another account's identity (Android writes its four keys in one commit).
- **Never leaves the device (ADR 0044):** `kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly` (not in iCloud Keychain, not
  in a backup or a device transfer; readable by a background launch once the device was unlocked since boot) and
  `kSecAttrSynchronizable = false` on every query. No access group: the widget extension never reads the session (it
  never loads the store or the sync engine, apps/ios/AGENTS.md).
- **Saves never sign out:** `save` updates the item in place and adds it only when it is missing; never delete-then-add,
  which a crash between the two would turn into a lost session.
- **Failures throw:** a Keychain status other than success / not found is `KeychainError(status:)`; an item it cannot
  read is `CorruptItem` (the caller reports it through `TPCore.Faults`, clears it and asks for a sign-in). `load()`
  answers nil only when there is no item, so a Keychain failure is never mistaken for "signed out".
- `nonisolated` (the package defaults to the main actor): the calls are synchronous and may block on securityd, so the
  app calls them off the main actor at launch and keeps the account in memory.
- **Tests:** `KeychainSessionStoreTests` run on the simulator but skip, by a Swift Testing `.enabled(if:)` trait, when the
  test host has no Keychain entitlement (`errSecMissingEntitlement`, -34018), which is the case of the SwiftPM test bundle
  (`xcodebuild test -scheme TodopiaUI-Package`); they run in the app-hosted tests, which are signed. Any other probe
  failure runs them, so they fail loudly. Each test uses a service of its own and removes its item.

## Other adapters

- `AppConfig` — the server URL, the OAuth redirect and the App Group from the Info.plist (`TPServerURL`, `TPAppGroup`,
  from `Config/*.xcconfig`), and the `-tp-ui-test` launch flag.
- `Storage` — `Application Support/todopia/<name>` directories, excluded from backup, protected
  `completeUntilFirstUserAuthentication` (background refresh and notification actions read the database after the first
  unlock).
- `Haptics` — lift / step / complete / refuse, prepared generators.
- `BackgroundTasks` — `BackgroundAssertions` (`UIKitBackgroundAssertions`: `beginBackgroundTask`; `run` / `keepAlive`
  run work inside one, an expiry cancels the work and ends the assertion inside the handler, a cancelled caller cancels
  the work) and `RefreshScheduling` (`BGRefreshScheduler`: registers `com.todopia.app.refresh` on the main queue before
  launch ends, submits `BGAppRefreshTaskRequest`s off the main actor; `isUnavailable` is the simulator / a switched-off
  Background App Refresh, not a failure), `RefreshRun` (one run: expiration handler on the main actor, `complete` once).
- `AlternateIcons` — the home-screen icon (app icons spec 2026-11-29 §5): `SystemAlternateIcons` is
  `UIApplication.shared`'s `supportsAlternateIcons`, `alternateIconName` and `setAlternateIconName` (async, throws; iOS
  shows its own alert). The shell's `AppIconApplier` drives it; tests use a fake.
- `ProcessLaunch` — the process's start time from `sysctl(KERN_PROC_PID)`: the origin of the shell's cold-start log.
- `Journal` + `DiagnosticsSubscriber` — the error journal (Android reliability spec §C): `Faults` reports and MetricKit's
  crash / hang diagnostics (delivered at the next launch) as rotated text files (50 entries, 1 MB) and a unified-log line
  (`com.todopia.app` / `journal`). Settings → About shows them (a later round).
