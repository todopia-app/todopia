// Port of apps/android/feature/account/src/main/kotlin/com/todopia/feature/account/AccountController.kt
import Foundation
import Observation
import TPAuth
import TPCore
import TPPlatform

/// Who is signed in, and every way of changing that (port of web/src/lib/model/account.svelte.ts, ADR 0003 and 0044).
///
/// `state` is observable on the main actor: `start()` reads the stored account and shows it at once, with no network;
/// `me()` confirms it in the background. The operations return the server's `AuthResult` for the form to show (an
/// `AuthMessages` sentence); the ones that change who is signed in run in the controller's own tasks, so a screen that
/// goes away mid-call cannot lose a session the server already issued.
///
/// - Sign-out is local-first (ADR 0003): the unconfirmed call is recorded (with the token), the local data is wiped, the
///   stored session cleared and `.signedOut` shown, and only then does the server hear of it (at most five seconds). A
///   call that never landed is repeated at the next `start()`. No cookie is shared on iOS, so a repeated call cannot end
///   a newer session and the sign-in never waits for it.
/// - A lost session (`onSessionLost()`) keeps the local data; signing in as a different user wipes it first.
/// - OAuth: `signInWithProvider` holds a PKCE verifier in memory for 10 minutes; the redirect is accepted only while one
///   is held, and only once.
@MainActor @Observable
public final class AccountController {
    /// Who is signed in.
    public private(set) var state: AccountState = .loading

    /// A one-off sentence for the sign-in screen (a failed OAuth sign-in, an unreadable saved session); shown once and
    /// cleared by `clearNotice()`, by the next sign-in attempt and when a session starts.
    public private(set) var notice: String?

    /// A provider's web sign-in is open.
    public private(set) var isSigningInWithProvider = false

    /// Called after every change of `state`, on the main actor. The shell starts the sync engine on `.signedIn` and
    /// stops it on anything else; the data wipe itself is `wipeLocalData`.
    @ObservationIgnored public var onStateChange: (@MainActor (AccountState) -> Void)?

    /// The bearer token of the signed-in session for the sync engine and `PhotosAPI`; readable from any thread.
    @ObservationIgnored public let tokens = SessionTokenSource()

    @ObservationIgnored private let api: AuthAPI
    @ObservationIgnored private let sessions: any SessionStore
    @ObservationIgnored private let stores: AccountStores
    @ObservationIgnored private let configuration: AccountConfiguration
    @ObservationIgnored private let wipeLocalData: @MainActor () async throws -> Void
    @ObservationIgnored private let webSession: any WebAuthSession
    @ObservationIgnored private let clock: any TPCore.Clock
    @ObservationIgnored private let signOutTimeout: Duration
    @ObservationIgnored private let supportsHTTPSCallback: Bool

    /// Serializes the changes of who is signed in.
    @ObservationIgnored private let transitions = AsyncGate()
    @ObservationIgnored private var started = false
    /// The last read of the stored session failed for a reason that says nothing about the item (the Keychain is locked
    /// before the first unlock, a transient error): `retryStart()` reads again. Not set for "no item" or a corrupt item.
    @ObservationIgnored private var restoreFailedTransiently = false
    @ObservationIgnored private var retryingStart = false
    @ObservationIgnored private var deleting = false
    @ObservationIgnored private var lostWhileDeleting = false
    @ObservationIgnored private var pendingOAuth: PendingOAuth?

    // The background work, kept so a test can wait for it (`settle()`).
    @ObservationIgnored private var refreshTask: Task<Void, Never>?
    @ObservationIgnored private var serverSignOuts: Task<Void, Never>?
    @ObservationIgnored private var lossTask: Task<Void, Never>?

    /// A flow older than this is refused (the server's handoff lives 60 s once the browser is done; the user may take
    /// a while with the provider's page).
    private static let oauthTTL: TimeInterval = 10 * 60

    /// - Parameters:
    ///   - wipeLocalData: deletes the device's local data (the database, the attachments' store and the App Group
    ///     queues); the shell provides it. Called on every sign-out, on a deletion, and when a different user signs in
    ///     over another user's data. Not called when a session is merely lost.
    ///   - webSession: the sign-in sheet of a provider; `SystemWebAuthSession()` in the app, a fake in tests.
    ///   - signOutTimeout: how long a sign-out waits for the server before leaving the call recorded for the next start.
    ///   - supportsHTTPSCallback: whether this system can wait for the https redirect (iOS 17.4); tests set it.
    public init(
        api: AuthAPI,
        sessions: any SessionStore,
        stores: AccountStores,
        configuration: AccountConfiguration,
        wipeLocalData: @escaping @MainActor () async throws -> Void,
        webSession: any WebAuthSession = SystemWebAuthSession(),
        clock: any TPCore.Clock = SystemClock(),
        signOutTimeout: Duration = .seconds(5),
        supportsHTTPSCallback: Bool = AccountConfiguration.systemSupportsHTTPSCallback
    ) {
        self.api = api
        self.sessions = sessions
        self.stores = stores
        self.configuration = configuration
        self.wipeLocalData = wipeLocalData
        self.webSession = webSession
        self.clock = clock
        self.signOutTimeout = signOutTimeout
        self.supportsHTTPSCallback = supportsHTTPSCallback
    }

    // MARK: - Start

    /// Reads the stored account: with one, `.signedIn` at once and no network (the `me()` refresh runs in the
    /// background); without, `.signedOut`. Sign-outs that never reached the server are repeated in the background.
    /// Returns once `state` is known. Call it once, at launch; a second call does nothing (see `retryStart()`).
    public func start() async {
        if started { return }
        started = true
        await boot(rereading: false)
    }

    /// Reads the stored session again after `start()` could not read it (the Keychain refuses reads before the device's
    /// first unlock after a restart, and an app launched in the background by a push or a widget finds it locked). The
    /// shell calls it when the data becomes readable and when the app comes to the foreground:
    /// `UIApplication.protectedDataDidBecomeAvailableNotification` and `scenePhase == .active`. It does nothing unless the
    /// last read failed that way, while nobody is signed in, and never clears anything. A session found is shown as at
    /// launch (`.signedIn`, the `me()` refresh behind it) and the "saved session could not be read" notice goes.
    public func retryStart() async {
        guard started, restoreFailedTransiently, !retryingStart else { return }
        retryingStart = true
        defer { retryingStart = false }
        await boot(rereading: true)
    }

    /// `rereading`: a second reading. It applies only while nobody has signed in meanwhile, and the sign-outs that never
    /// reached the server are not started again (the first reading did).
    private func boot(rereading: Bool) async {
        restoreFailedTransiently = false
        let stored = await restoreAccount()
        let pending = await pendingSignOuts()
        if let stored, pending.contains(where: { $0.token == stored.token }) {
            // The process died in the middle of a sign-out's local part: finish it before showing anything.
            await transitions.run {
                if rereading, state != .signedOut { return }
                await leaveLocally()
                setState(.signedOut)
            }
        } else if let stored {
            let shown = await transitions.run { () -> Bool in
                if rereading, state != .signedOut { return false }
                await ensureOwner(stored)
                setState(.signedIn(stored))
                return true
            }
            if shown { refreshTask = Task { await refresh(stored.token) } }
        } else {
            if rereading, !restoreFailedTransiently, notice == AccountStrings.sessionUnreadable { notice = nil }
            if !rereading { setState(.signedOut) }
        }
        if !rereading, !pending.isEmpty { serverSignOuts = Task { await retry(pending) } }
    }

    /// The stored account. A Keychain failure is not "signed out": it is reported, shown as a notice, and the user
    /// signs in again (a transient failure leaves the stored session untouched; one that is unreadable is cleared).
    private func restoreAccount() async -> StoredAccount? {
        let sessions = sessions
        do {
            return try await offMainThrowing { try sessions.load() }
        } catch {
            Faults.report(area: "account.restore", error: error)
            notice = AccountStrings.sessionUnreadable
            if error is KeychainSessionStore.CorruptItem {
                await clearSession()
            } else {
                restoreFailedTransiently = true
            }
            return nil
        }
    }

    private func pendingSignOuts() async -> [PendingSignOut] {
        let signOuts = stores.signOuts
        do {
            return try await offMainThrowing { try signOuts.all() }
        } catch {
            Faults.report(area: "account.signout.list", error: error)
            return []
        }
    }

    // MARK: - Sign in, sign up, reset

    /// The sign-in providers the server has configured; none when it cannot be reached (email sign-in still works).
    public func providers() async throws(CancellationError) -> [String] {
        try await api.providers().value ?? []
    }

    /// Whether a provider's web sign-in can run on this system with this configuration (see `OAuthRedirectTarget`).
    public var canSignInWithProvider: Bool {
        configuration.webCallback(supportsHTTPSCallback: supportsHTTPSCallback) != nil
    }

    public func signIn(email: String, password: String) async -> AuthResult<Void> {
        notice = nil
        return await inScope {
            let result = await self.scoped { try await self.api.signIn(email: AuthInput.normalizeEmail(email), password: password) }
            return await self.establishFrom(result)
        }
    }

    /// Mails a code; the account exists once `verifySignUp` confirms it.
    public func signUp(email: String, password: String) async throws(CancellationError) -> AuthResult<Void> {
        try await api.signUp(email: AuthInput.normalizeEmail(email), password: password)
    }

    public func verifySignUp(email: String, code: String) async -> AuthResult<Void> {
        await inScope {
            let result = await self.scoped {
                try await self.api.verifySignUp(email: AuthInput.normalizeEmail(email), code: AuthInput.normalizeCode(code))
            }
            return await self.establishFrom(result)
        }
    }

    public func requestReset(email: String) async throws(CancellationError) -> AuthResult<Void> {
        try await api.requestReset(email: AuthInput.normalizeEmail(email))
    }

    /// Sets the new password and signs in (the server ends every other session of the user).
    public func confirmReset(email: String, code: String, password: String) async -> AuthResult<Void> {
        await inScope {
            let result = await self.scoped {
                try await self.api.confirmReset(
                    email: AuthInput.normalizeEmail(email), code: AuthInput.normalizeCode(code), password: password
                )
            }
            return await self.establishFrom(result)
        }
    }

    // MARK: - OAuth

    /// Signs in with `provider` (`google`, `github`, `linkedin`): a fresh PKCE pair, the server's start URL in the
    /// system's web sign-in sheet, the redirect traded for a session. A failure becomes `notice`; closing the sheet
    /// changes nothing. A second call while a sheet is open does nothing.
    public func signInWithProvider(_ provider: String) async {
        await inScope { await self.runProviderSignIn(provider) }
    }

    private func runProviderSignIn(_ provider: String) async {
        guard !isSigningInWithProvider else { return }
        guard let callback = configuration.webCallback(supportsHTTPSCallback: supportsHTTPSCallback) else {
            notice = AccountStrings.providersNeedNewerSystem
            return
        }
        notice = nil
        isSigningInWithProvider = true
        defer { isSigningInWithProvider = false }
        let pkce = PKCE.generate()
        pendingOAuth = PendingOAuth(verifier: pkce.verifier, startedAt: clock.now())
        let url = api.oauthStartURL(provider: provider, challenge: pkce.challenge)
        switch await webSession.authenticate(url: url, callback: callback) {
        case .redirect(let redirect):
            await completeOAuth(redirect, fromSession: true)
        case .cancelled:
            pendingOAuth = nil
        case .failed:
            pendingOAuth = nil
            notice = AuthMessages.forOAuth(.failed)
        }
    }

    /// Handles a redirect that did not come through the sheet (an https link the system opened the app with). A URL that
    /// is not the redirect, or one that arrives with no flow in progress, is ignored.
    public func handleRedirect(_ url: URL) async {
        await inScope { await self.completeOAuth(url, fromSession: false) }
    }

    /// `fromSession`: the URL is what the web sheet returned, so one that is not the redirect is a failure to show; from
    /// anywhere else it is somebody else's URL and is ignored without touching the flow.
    private func completeOAuth(_ redirect: URL, fromSession: Bool) async {
        let callback = NativeRedirect.parse(redirect.absoluteString, host: configuration.appLinkHost)
        if case .notOurs = callback {
            if fromSession {
                pendingOAuth = nil
                notice = AuthMessages.forOAuth(.failed)
            }
            return
        }
        guard let pending = pendingOAuth else {
            // The sheet's own redirect with no flow left: an external redirect (`handleRedirect`) consumed it while the
            // sheet was open. If that one signed in there is nothing to say; otherwise the user must not be left with
            // a sheet that closed and nothing else.
            if fromSession, !state.isSignedIn { notice = AuthMessages.forOAuth(.failed) }
            return
        }
        pendingOAuth = nil
        if clock.now().timeIntervalSince(pending.startedAt) > Self.oauthTTL {
            notice = AuthMessages.forOAuth(.failed)
            return
        }
        switch callback {
        case .error(let kind, _):
            notice = AuthMessages.forOAuth(kind)
        case .code(let code):
            let result = await scoped { try await self.api.exchangeOAuth(code: code, verifier: pending.verifier) }
            if case .failure(let error) = await establishFrom(result) { notice = AuthMessages.forError(error) }
        case .notOurs:
            break
        }
    }

    /// Dismisses `notice`.
    public func clearNotice() {
        notice = nil
    }

    // MARK: - Sign out, deletion

    /// Signs out of this device (local-first, see the class comment). Returns once the local part is done.
    public func signOut() async {
        await leave(.this)
    }

    /// Signs out of every device, then as `signOut()`.
    public func signOutEverywhere() async {
        await leave(.all)
    }

    /// Mails the account deletion's confirmation code to the account's email.
    public func requestDeletion() async throws(CancellationError) -> AuthResult<Void> {
        guard let token = currentToken else { return .failure(.unauthenticated) }
        let result = try await api.requestAccountDeletion(token: token)
        if result.error == .unauthenticated { onSessionLost(token: token) }
        return result
    }

    /// Deletes the account with the mailed `code`; on success the local data is wiped and the state is `.signedOut` (no
    /// sign-out call: the session is gone with the account). A session loss reported by the sync engine meanwhile (the
    /// server closes this session's socket as the delete commits) is held back and applied only if the deletion failed.
    public func confirmDeletion(code: String) async -> AuthResult<Void> {
        await inScope {
            guard let token = self.currentToken else { return .failure(.unauthenticated) }
            self.deleting = true
            self.lostWhileDeleting = false
            let result = await self.scoped {
                try await self.api.confirmAccountDeletion(token: token, code: AuthInput.normalizeCode(code))
            }
            if case .success = result {
                await self.transitions.run {
                    await self.leaveLocally()
                    self.setState(.signedOut)
                }
            }
            let lost = self.lostWhileDeleting
            self.deleting = false
            self.lostWhileDeleting = false
            if result.value == nil, lost || result.error == .unauthenticated { self.onSessionLost(token: token) }
            return result
        }
    }

    /// The sync engine (or any call) found `token` rejected: the local data stays, the state becomes `.sessionLost` and
    /// the stored session is cleared. A report about a session that is no longer the signed-in one (the user signed
    /// out, or in again, while the 401 travelled) is ignored, so a late report can never mark a newer session lost.
    /// The shell passes the token its request was made with (`tokens.token` read when the engine connected).
    public func onSessionLost(token: String) {
        guard currentToken == token else { return }
        if deleting {
            lostWhileDeleting = true
            return
        }
        lossTask = Task { await markLost(token) }
    }

    /// `onSessionLost(token:)` about the session signed in right now. For a caller that has no token of its own; it
    /// cannot tell a late report from a current one, so a shell that knows which session its engine ran for passes it.
    public func onSessionLost() {
        guard let token = currentToken else { return }
        onSessionLost(token: token)
    }

    private func markLost(_ token: String) async {
        await transitions.run {
            guard case .signedIn(let account) = state, account.token == token else { return }
            setState(.sessionLost(account))
            await clearSession()
        }
    }

    // MARK: - Establishing a session

    private func establishFrom(_ result: AuthResult<Session>) async -> AuthResult<Void> {
        switch result {
        case .success(let session):
            if await establish(session.toStoredAccount(), requireCurrent: nil) { return .success(()) }
            // The server issued a session this device cannot keep: end it there rather than leave it orphaned.
            let token = session.token
            let api = api
            serverSignOuts = Task { _ = await withTimeout(.seconds(5)) { try await api.signOut(token: token) } }
            return .failure(.unknown(code: "session_store"))
        case .failure(let error):
            return .failure(error)
        }
    }

    /// Makes `account` the signed-in one: another user's local data is wiped first (the owner record, or the lost
    /// session's user), then the session is stored and shown. `requireCurrent` (a refresh) applies only while that token
    /// is still the signed-in one. False when the session could not be stored.
    private func establish(_ account: StoredAccount, requireCurrent: String?) async -> Bool {
        await transitions.run {
            let current = state.signedInAccount
            if let requireCurrent, current?.token != requireCurrent { return true }
            if current == account { return true }
            let stores = stores
            let previous = await offMain { stores.owner.get() } ?? state.lostAccount?.userId
            var owner = account.userId
            if let previous, previous != account.userId, !(await wipe()) { owner = unknownOwner }
            let sessions = sessions
            let ownerToStore = owner
            do {
                try await offMainThrowing {
                    try sessions.save(account)
                    stores.owner.set(ownerToStore)
                }
            } catch {
                Faults.report(area: "account.session.save", error: error)
                return false
            }
            setState(.signedIn(account))
            return true
        }
    }

    /// The first start after an update, or leftover data of someone else: settle whose data the device holds.
    private func ensureOwner(_ account: StoredAccount) async {
        let stores = stores
        let owner = await offMain { stores.owner.get() }
        if owner == account.userId { return }
        if owner == nil {
            await offMain { stores.owner.set(account.userId) }
        } else {
            let wiped = await wipe()
            let next = wiped ? account.userId : unknownOwner
            await offMain { stores.owner.set(next) }
        }
    }

    private func refresh(_ token: String) async {
        switch await scoped({ try await self.api.me(token: token) }) {
        case .success(let me):
            _ = await establish(Session(token: token, me: me).toStoredAccount(), requireCurrent: token)
        case .failure(let error):
            if error == .unauthenticated { onSessionLost(token: token) }
        }
    }

    // MARK: - Sign-out

    private func leave(_ kind: SignOutKind) async {
        await inScope {
            let pending: PendingSignOut? = await self.transitions.run {
                let live = self.state.signedInAccount
                guard live != nil || self.state.lostAccount != nil else { return nil }
                // A lost session has nothing to end on the server.
                let pending = live.map { PendingSignOut(kind: kind, token: $0.token) }
                // Recorded before anything is deleted: if the process dies now, the next start finishes the job.
                if let pending { await self.record(pending) }
                await self.leaveLocally()
                self.setState(.signedOut)
                return pending
            }
            if let pending { self.serverSignOuts = Task { await self.sendSignOut(pending) } }
        }
    }

    /// Records an unconfirmed sign-out. A store that fails is reported and the sign-out goes on: the local part matters
    /// more (the device may be shared), and the call is still made at once; only its retry at the next start is lost.
    private func record(_ pending: PendingSignOut) async {
        let signOuts = stores.signOuts
        do {
            try await offMainThrowing { try signOuts.add(pending) }
        } catch {
            Faults.report(area: "account.signout.record", error: error)
        }
    }

    /// The local part of every sign-out and of a deletion: wipe the data, then forget the session and the owner.
    private func leaveLocally() async {
        let wiped = await wipe()
        await clearSession()
        let stores = stores
        await offMain {
            if wiped { stores.owner.clear() } else { stores.owner.set(unknownOwner) }
        }
        pendingOAuth = nil
    }

    private func clearSession() async {
        let sessions = sessions
        do {
            try await offMainThrowing { try sessions.clear() }
        } catch {
            // The pending sign-out's record keeps the next start from showing this session again.
            Faults.report(area: "account.session.clear", error: error)
        }
    }

    private func retry(_ pending: [PendingSignOut]) async {
        for item in pending { await sendSignOut(item) }
    }

    /// Calls the server (at most `signOutTimeout`); the record goes once the server answered, or refused for good.
    private func sendSignOut(_ pending: PendingSignOut) async {
        let api = api
        let result = await withTimeout(signOutTimeout) { () async throws -> AuthResult<Void> in
            switch pending.kind {
            case .this: try await api.signOut(token: pending.token)
            case .all: try await api.signOutEverywhere(token: pending.token)
            }
        }
        guard let result else { return }
        // 401 means the session was already gone; a refusal that is not transient would never succeed.
        let landed: Bool =
            switch result {
            case .success: true
            case .failure(let error): !error.isRetryable
            }
        guard landed else { return }
        let signOuts = stores.signOuts
        do {
            try await offMainThrowing { try signOuts.remove(pending) }
        } catch {
            Faults.report(area: "account.signout.remove", error: error)
        }
    }

    // MARK: - Helpers

    private var currentToken: String? { state.signedInAccount?.token }

    private func setState(_ next: AccountState) {
        guard state != next else { return }
        state = next
        tokens.set(next.signedInAccount?.token)
        if next.isSignedIn { notice = nil }
        onStateChange?(next)
    }

    /// Deletes the local data. A failure does not stop the caller: it returns false and the owner becomes unknown.
    private func wipe() async -> Bool {
        do {
            try await wipeLocalData()
            return true
        } catch {
            Faults.report(area: "account.wipe", error: error)
            return false
        }
    }

    /// Runs `body` in a task of its own and waits for it: a caller that is cancelled does not abandon it.
    private func inScope<T: Sendable>(_ body: @escaping @MainActor () async -> T) async -> T {
        await Task { await body() }.value
    }

    /// An API call of the controller's own tasks, which are never cancelled.
    private func scoped<T: Sendable>(
        _ operation: () async throws -> AuthResult<T>
    ) async -> AuthResult<T> {
        do {
            return try await operation()
        } catch {
            // `AuthAPI` throws only a cancellation, and no task of the controller is ever cancelled.
            return .failure(.network)
        }
    }

    /// Test hook: waits for the background work started so far (the refresh, the server calls of a sign-out, a loss).
    func settle() async {
        await refreshTask?.value
        await serverSignOuts?.value
        await lossTask?.value
    }
}
