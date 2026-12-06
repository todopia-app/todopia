// The cold path in Instruments (the twin of apps/android/app/src/main/kotlin/com/todopia/app/wiring/Tracing.kt): named
// `os_signpost` intervals under the subsystem `com.todopia.app`, category `startup`, free when nothing records. The
// names are the measurements' handles (Instruments' os_signpost track, the UI smoke suite's budgets): change both.
import Foundation
import os
import TPPlatform

nonisolated enum Startup {
    static let signposter = OSSignposter(subsystem: "com.todopia.app", category: "startup")
    private static let log = Logger(subsystem: "com.todopia.app", category: "startup")

    /// The stored account's database is opened and read before the account is confirmed (`PreparedStore`).
    static let prepare: StaticString = "tp.store.prepare"
    /// The account's stored session is read (Keychain, off the main actor) and the state is known.
    static let account: StaticString = "tp.account.start"
    /// A signed-in account's session is built (the engine, its database handle, the transport).
    static let sessionOpen: StaticString = "tp.session.open"
    /// The store is read and decoded off the main actor and swapped in: the end is "store hydrated".
    static let hydrate: StaticString = "tp.session.hydrate"

    /// Marks "store hydrated" and logs how long after the process's start it came (one line, `startup` category).
    static func hydrated(rows: Int) {
        signposter.emitEvent("tp.store.hydrated")
        if let ms = ProcessLaunch.millisecondsSinceLaunch() {
            log.info("store hydrated \(ms, privacy: .public) ms after the process started (\(rows, privacy: .public) rows)")
        }
    }
}
