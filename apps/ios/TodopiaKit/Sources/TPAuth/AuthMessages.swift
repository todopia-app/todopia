// Port of apps/android/auth/src/main/kotlin/com/todopia/auth/AuthMessages.kt
/// One English sentence per failure, the web's wording (`messageFor` of web/src/lib/commands/messages.ts and
/// notice-messages.ts). The app may localise instead; these are the defaults.
public enum AuthMessages {
    public static func forError(_ error: AuthError) -> String {
        switch error {
        case .invalidRequest: "Something is wrong with that request. Check what you entered and try again."
        case .invalidEmail: "That email address does not look right."
        case .weakPassword: "Choose a password of 10 to 128 characters."
        case .invalidCode: "That code is not right. Check the email and try again."
        case .codeExpired: "This code has expired. Send a new one."
        case .invalidCredentials: "Wrong email or password."
        case .unauthenticated: "You are signed out. Sign in again."
        case .forbiddenOrigin: "This request was blocked. Update the app and try again."
        case .notFound: "This feature is not available."
        case .accountExists: "An account with this email already exists. Sign in instead."
        case .noPassword: "This account has no password. Use Forgot password to set one."
        case .lastMethod:
            "You cannot remove your only way to sign in. Add a password or link another provider first."
        case .rateLimited(let seconds): rateLimited(seconds)
        case .mailFailed: "We could not send the email. Try again in a moment."
        case .unavailable, .server: "The server is unavailable. Try again in a moment."
        case .unknown: "Something went wrong. Try again in a moment."
        case .network: "Cannot reach the server. Check your connection and try again."
        }
    }

    public static func forOAuth(_ kind: OAuthErrorKind) -> String {
        switch kind {
        case .cancelled: "Sign-in was cancelled."
        case .failed, .other: "Signing in with that provider failed. Try again or use another method."
        case .emailUnverified: "That provider has no verified email for you. Verify it there, or use another method."
        case .identityTaken: "That account is already linked to another user."
        }
    }

    private static func rateLimited(_ seconds: Int?) -> String {
        guard let seconds else { return "Too many attempts. Try again in a moment." }
        return "Too many attempts. Try again in \(seconds) \(seconds == 1 ? "second" : "seconds")."
    }
}
