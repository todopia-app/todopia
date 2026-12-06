// Port of apps/android/auth/src/test/kotlin/com/todopia/auth/ModelsTest.kt, with the in-memory SessionStore's tests.
import Foundation
import Testing
@testable import TPAuth

struct ModelsTests {
    let me = Me(
        userId: "u-1", email: "a@b.co", hasPassword: true, providers: ["google"], workspaceId: "w-1",
        attachments: true, storageQuota: 10
    )
    let token = "secret-token-value"

    @Test func aSessionKeepsItsIdentityForStorage() {
        #expect(
            Session(token: token, me: me).toStoredAccount()
                == StoredAccount(token: token, userId: "u-1", workspaceId: "w-1", email: "a@b.co")
        )
    }

    @Test func tokensAreNeverPrinted() {
        let values: [Any] = [
            Session(token: token, me: me),
            StoredAccount(token: token, userId: "u-1", workspaceId: "w-1", email: "a@b.co"),
        ]
        for value in values {
            #expect(!String(describing: value).contains(token))
            #expect(!String(reflecting: value).contains(token))
            #expect(!"\(value)".contains(token))
            var dumped = ""
            dump(value, to: &dumped)
            #expect(!dumped.contains(token))
        }
        #expect(String(describing: Session(token: token, me: me)).contains("u-1"))
    }

    @Test func everyErrorHasAMessage() {
        let errors: [AuthError] = [
            .invalidRequest, .invalidEmail, .weakPassword, .invalidCode, .codeExpired, .invalidCredentials,
            .unauthenticated, .forbiddenOrigin, .notFound, .accountExists, .noPassword, .lastMethod,
            .rateLimited(retryAfterSeconds: nil), .mailFailed, .unavailable, .unknown(code: "x"), .network,
            .server(status: 500),
        ]
        for e in errors {
            #expect(!AuthMessages.forError(e).trimmingCharacters(in: .whitespaces).isEmpty, "\(e)")
        }
        for k in OAuthErrorKind.allCases {
            #expect(!AuthMessages.forOAuth(k).trimmingCharacters(in: .whitespaces).isEmpty, "\(k)")
        }
    }

    @Test func rateLimitedNamesTheWait() {
        #expect(AuthMessages.forError(.rateLimited(retryAfterSeconds: 1)) == "Too many attempts. Try again in 1 second.")
        #expect(AuthMessages.forError(.rateLimited(retryAfterSeconds: 30)) == "Too many attempts. Try again in 30 seconds.")
        #expect(AuthMessages.forError(.rateLimited(retryAfterSeconds: nil)) == "Too many attempts. Try again in a moment.")
    }

    @Test func resultHelpers() {
        let ok: AuthResult<Int> = .success(2)
        let failed: AuthResult<Int> = .failure(.network)
        #expect(ok.value == 2)
        #expect(ok.error == nil)
        #expect(failed.value == nil)
        #expect(failed.error == .network)
        #expect(ok.map { $0 * 2 } == .success(4))
        #expect(failed.map { $0 * 2 } == failed)
    }

    @Test func theInMemoryStoreKeepsOneAccount() {
        let store = InMemorySessionStore()
        #expect(store.load() == nil)
        let account = Session(token: token, me: me).toStoredAccount()
        store.save(account)
        #expect(store.load() == account)
        let other = StoredAccount(token: "other", userId: "u-2", workspaceId: "w-2", email: "c@d.co")
        store.save(other)
        #expect(store.load() == other)
        store.clear()
        #expect(store.load() == nil)
        #expect(InMemorySessionStore(account).load() == account)
    }
}
