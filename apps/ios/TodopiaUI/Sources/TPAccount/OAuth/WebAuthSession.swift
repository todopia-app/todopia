// iOS-only: Android opens a Custom Tab and receives the redirect in `OAuthRedirectActivity`; iOS runs the sign-in in an
// `ASWebAuthenticationSession`, which returns the redirect to the process that started it.
import AuthenticationServices
import UIKit

/// How a web sign-in ended.
public nonisolated enum WebAuthOutcome: Equatable, Sendable {
    /// The browser ended at a URL that matched the callback.
    case redirect(URL)
    /// The user closed the sheet.
    case cancelled
    /// The session could not start or ended with an error.
    case failed
}

/// Runs the provider's sign-in in the system's web authentication sheet. The seam the controller's tests fake.
@MainActor
public protocol WebAuthSession {
    func authenticate(url: URL, callback: WebAuthCallback) async -> WebAuthOutcome
}

/// The real one: an `ASWebAuthenticationSession` in the key window.
///
/// `prefersEphemeralWebBrowserSession` is on: the sheet shares no cookies with Safari or with an earlier sign-in, so the
/// provider always asks which account to use (the server also asks for the account chooser, ADR 0044: a sign-in someone
/// else started never completes silently as whoever Safari happens to be signed in as), nothing of the provider's
/// session stays on the device after the sheet closes, and the system shows no "wants to use ... to sign in" alert (it
/// is only for sessions that share cookies). The cost is typing the provider's password each time (a password manager
/// fills it).
@MainActor
public final class SystemWebAuthSession: WebAuthSession {
    public init() {}

    public func authenticate(url: URL, callback: WebAuthCallback) async -> WebAuthOutcome {
        guard let window = Self.keyWindow() else { return .failed }
        let run = Run(window: window)
        return await withTaskCancellationHandler {
            await run.start(url: url, callback: callback)
        } onCancel: {
            Task { @MainActor in run.cancel() }
        }
    }

    /// The foreground active scene's key window (the sheet's anchor).
    static func keyWindow() -> UIWindow? {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        let active = scenes.filter { $0.activationState == .foregroundActive }
        return (active + scenes).lazy.compactMap { $0.keyWindow ?? $0.windows.first }.first
    }

    /// One run: the session, its anchor and the continuation that is resumed exactly once.
    @MainActor
    private final class Run: NSObject, ASWebAuthenticationPresentationContextProviding {
        private let window: UIWindow
        private var session: ASWebAuthenticationSession?
        private var continuation: CheckedContinuation<WebAuthOutcome, Never>?

        init(window: UIWindow) {
            self.window = window
        }

        func start(url: URL, callback: WebAuthCallback) async -> WebAuthOutcome {
            await withCheckedContinuation { continuation in
                self.continuation = continuation
                let session = Self.makeSession(url: url, callback: callback) { [weak self] result in
                    Task { @MainActor in self?.finish(result) }
                }
                session.presentationContextProvider = self
                session.prefersEphemeralWebBrowserSession = true
                self.session = session
                if !session.start() { finish(.failed) }
            }
        }

        func cancel() {
            // The session answers its handler with `canceledLogin`, which resumes the run as `.cancelled`.
            session?.cancel()
        }

        func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor { window }

        private func finish(_ outcome: WebAuthOutcome) {
            guard let continuation else { return }
            self.continuation = nil
            session = nil
            continuation.resume(returning: outcome)
        }

        private static func makeSession(
            url: URL,
            callback: WebAuthCallback,
            completion: @escaping @Sendable (WebAuthOutcome) -> Void
        ) -> ASWebAuthenticationSession {
            let handler: @Sendable (URL?, (any Error)?) -> Void = { url, error in
                completion(outcome(url: url, error: error))
            }
            if #available(iOS 17.4, *) {
                let native: ASWebAuthenticationSession.Callback =
                    switch callback {
                    case .https(let host, let path): .https(host: host, path: path)
                    case .customScheme(let scheme): .customScheme(scheme)
                    }
                return ASWebAuthenticationSession(url: url, callback: native, completionHandler: handler)
            }
            // Before 17.4 only the custom scheme can be waited for (the controller offers no https redirect there).
            guard case .customScheme(let scheme) = callback else {
                preconditionFailure("an https callback needs iOS 17.4; the controller hides the providers before")
            }
            return ASWebAuthenticationSession(url: url, callbackURLScheme: scheme, completionHandler: handler)
        }

        private nonisolated static func outcome(url: URL?, error: (any Error)?) -> WebAuthOutcome {
            if let error {
                let code = (error as? ASWebAuthenticationSessionError)?.code
                return code == .canceledLogin ? .cancelled : .failed
            }
            guard let url else { return .failed }
            return .redirect(url)
        }
    }
}
