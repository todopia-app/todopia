import Foundation
import Testing

@testable import TPAccount

struct ConfigurationTests {
    @Test func anHTTPSOriginIsTheAppLinkRedirectOnItsHost() {
        let config = AccountConfiguration(serverURL: URL(string: "https://todopia.app")!)
        #expect(config.redirect == .appLink(host: "todopia.app"))
        #expect(config.appLinkHost == "todopia.app")
    }

    @Test func theDevelopmentServerIsTheCustomScheme() {
        let config = AccountConfiguration(serverURL: URL(string: "http://127.0.0.1:8180")!)
        #expect(config.redirect == .customScheme)
        #expect(config.appLinkHost == NativeRedirect.defaultAppLinkHost)
    }

    @Test func anHTTPSOriginWithAPortHasNoAppLink() {
        // An associated domain has no port: such a deployment is a development one.
        #expect(AccountConfiguration(serverURL: URL(string: "https://staging.test:8443")!).redirect == .customScheme)
    }

    @Test func anExplicitRedirectWins() {
        let config = AccountConfiguration(
            serverURL: URL(string: "https://todopia.app")!, redirect: .customScheme
        )
        #expect(config.redirect == .customScheme)
    }

    @Test func theCallbackFollowsTheRedirectAndTheSystem() {
        let production = AccountConfiguration(serverURL: URL(string: "https://todopia.app")!)
        #expect(
            production.webCallback(supportsHTTPSCallback: true)
                == .https(host: "todopia.app", path: "/api/auth/oauth/native")
        )
        #expect(production.webCallback(supportsHTTPSCallback: false) == nil)
        let development = AccountConfiguration(serverURL: URL(string: "http://127.0.0.1:8180")!)
        #expect(development.webCallback(supportsHTTPSCallback: false) == .customScheme("com.todopia.app"))
        #expect(development.webCallback(supportsHTTPSCallback: true) == .customScheme("com.todopia.app"))
    }

    @Test func theSimulatorSupportsTheHTTPSCallback() {
        #expect(AccountConfiguration.systemSupportsHTTPSCallback, "the test host runs iOS 17.4 or later")
    }
}
