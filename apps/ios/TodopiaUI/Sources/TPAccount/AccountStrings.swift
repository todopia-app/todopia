// Port of apps/android/feature/account/src/main/res/values/strings.xml (the account strings; the settings' are not here).
import Foundation

/// Every sentence of the account feature that is not an `AuthMessages` one (those are the web's wording, English, in
/// TPAuth). Keys of the app's string catalog, which comes later, with their English text as the default: until then the
/// default is shown. A key names its screen; a value with a name or a number takes it as an interpolation.
nonisolated enum AccountStrings {
    // MARK: Sign in, sign up, reset
    static var signInTitle: String { String(localized: "account.signIn.title", defaultValue: "Sign in") }
    static var signIn: String { String(localized: "account.signIn.button", defaultValue: "Sign in") }
    static var createTitle: String { String(localized: "account.create.title", defaultValue: "Create your account") }
    static var resetTitle: String { String(localized: "account.reset.title", defaultValue: "Reset your password") }
    static var email: String { String(localized: "account.field.email", defaultValue: "Email") }
    static var password: String { String(localized: "account.field.password", defaultValue: "Password") }
    static var passwordNew: String {
        String(localized: "account.field.passwordNew", defaultValue: "Password (10 to 128 characters)")
    }
    static var passwordNewReset: String {
        String(localized: "account.field.passwordNewReset", defaultValue: "New password (10 to 128 characters)")
    }
    static var showPassword: String { String(localized: "account.password.show.label", defaultValue: "Show password") }
    static var hidePassword: String { String(localized: "account.password.hide.label", defaultValue: "Hide password") }
    static var show: String { String(localized: "account.password.show", defaultValue: "Show") }
    static var hide: String { String(localized: "account.password.hide", defaultValue: "Hide") }
    static var forgotPassword: String { String(localized: "account.link.forgot", defaultValue: "Forgot password?") }
    static var createLink: String { String(localized: "account.link.create", defaultValue: "Create an account") }
    static var alreadyHaveAccount: String {
        String(localized: "account.link.already", defaultValue: "Already have an account?")
    }
    static var signInLink: String { String(localized: "account.link.signIn", defaultValue: "Sign in") }
    static var sendCode: String { String(localized: "account.button.sendCode", defaultValue: "Send a code") }
    static var backToSignIn: String { String(localized: "account.link.backToSignIn", defaultValue: "Back to sign in") }
    static var createAccount: String { String(localized: "account.button.createAccount", defaultValue: "Create account") }
    static var setPassword: String {
        String(localized: "account.button.setPassword", defaultValue: "Set password and sign in")
    }
    static var enterPassword: String { String(localized: "account.error.enterPassword", defaultValue: "Enter your password.") }
    static var sessionLost: String {
        String(
            localized: "account.signIn.sessionLost",
            defaultValue: "Your session ended. Sign in again to keep your changes syncing."
        )
    }
    static var sessionUnreadable: String {
        String(
            localized: "account.signIn.sessionUnreadable",
            defaultValue: "We could not read your saved session on this device. Sign in again."
        )
    }
    static var working: String { String(localized: "account.working", defaultValue: "Working") }
    static var brand: String { "todopia" }

    // MARK: The code step
    static func codeIntro(_ email: String) -> String {
        String(
            localized: "account.code.intro",
            defaultValue: "We sent a 6-digit code to \(email). It expires in 15 minutes."
        )
    }
    static var code: String { String(localized: "account.code.field", defaultValue: "Code") }
    static var useDifferentEmail: String {
        String(localized: "account.code.differentEmail", defaultValue: "Use a different email")
    }
    static var resend: String { String(localized: "account.code.resend", defaultValue: "Send a new code") }
    static func resendIn(_ seconds: Int) -> String {
        String(localized: "account.code.resendIn", defaultValue: "Send a new code in \(seconds) s")
    }
    static var codeResent: String { String(localized: "account.code.resent", defaultValue: "A new code was sent.") }

    // MARK: Providers
    static var or: String { String(localized: "account.providers.or", defaultValue: "or") }
    static func continueWith(_ provider: String) -> String {
        String(localized: "account.providers.continue", defaultValue: "Continue with \(provider)")
    }
    static var providersNeedNewerSystem: String {
        String(
            localized: "account.providers.needNewerSystem",
            defaultValue: "Signing in with Google, GitHub or LinkedIn needs iOS 17.4 or later. Use your email instead."
        )
    }

    // MARK: The account section
    static var sectionEmail: String { String(localized: "account.section.email", defaultValue: "Email") }
    static var signOut: String { String(localized: "account.signOut", defaultValue: "Sign out") }
    static var signOutTitle: String { String(localized: "account.signOut.title", defaultValue: "Sign out?") }
    static var signOutAnyway: String { String(localized: "account.signOut.anyway", defaultValue: "Sign out anyway") }
    static var signOutEverywhere: String {
        String(localized: "account.signOutEverywhere", defaultValue: "Sign out everywhere")
    }
    static var signOutAllTitle: String {
        String(localized: "account.signOutEverywhere.title", defaultValue: "Sign out of all devices?")
    }
    static var signOutAllBody: String {
        String(
            localized: "account.signOutEverywhere.body",
            defaultValue: "You will be signed out on every device, and AI assistants will be disconnected."
        )
    }
    static func unsynced(_ count: Int) -> String {
        if count == 1 {
            return String(
                localized: "account.unsynced.one",
                defaultValue: "\(count) change hasn't synced yet and will be lost. Stay online until it syncs to keep it."
            )
        }
        return String(
            localized: "account.unsynced.other",
            defaultValue: "\(count) changes haven't synced yet and will be lost. Stay online until they sync to keep them."
        )
    }
    static var delete: String { String(localized: "account.delete", defaultValue: "Delete account") }
    static var deleteTitle: String { String(localized: "account.delete.title", defaultValue: "Delete account?") }
    static var deleteBody: String {
        String(
            localized: "account.delete.body",
            defaultValue: "This permanently deletes your account and all its tasks on every device. We will email you a code to confirm."
        )
    }
    static var deleteContinue: String { String(localized: "account.delete.continue", defaultValue: "Continue") }
    static func deleteIntro(_ email: String) -> String {
        String(
            localized: "account.delete.intro",
            defaultValue: "This permanently deletes your account and all its tasks on every device. We sent a code to \(email)."
        )
    }
    static var deleteForever: String { String(localized: "account.delete.forever", defaultValue: "Delete forever") }
    static var cancel: String { String(localized: "account.cancel", defaultValue: "Cancel") }
}
