// Port of apps/android/feature/account/src/main/kotlin/com/todopia/feature/account/AccountState.kt
import TPAuth

/// Who is signed in on this device (the web's `AccountStatus` of web/src/lib/model/account.svelte.ts, plus
/// `sessionLost`).
public nonisolated enum AccountState: Equatable, Sendable {
    /// Before the stored account was read. Nothing is shown.
    case loading
    case signedOut
    /// The account is known from the device and shown at once; the server confirms it in the background.
    case signedIn(StoredAccount)
    /// The server rejected the token (the sync engine's 401 / 4401, or a `me()` answering 401): the session is gone, the
    /// local data is kept and the sign-in screen asks for a new session. Signing in as the same user resumes (the
    /// unsynced changes are still in the outbox); as another user, the local data is deleted first.
    case sessionLost(StoredAccount)

    /// The account while signed in.
    public var signedInAccount: StoredAccount? {
        if case .signedIn(let account) = self { account } else { nil }
    }

    /// The account of a lost session.
    public var lostAccount: StoredAccount? {
        if case .sessionLost(let account) = self { account } else { nil }
    }

    public var isSignedIn: Bool { signedInAccount != nil }
}
