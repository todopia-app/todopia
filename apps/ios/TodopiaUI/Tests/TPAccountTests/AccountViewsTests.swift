// The screens hosted in a window on the simulator: the text fields the system sees (content types for the password
// manager and the one-time-code autofill, keyboards, return keys), that every screen lays out at the largest Dynamic Type,
// and that the themes draw them differently. Behaviour is in the models' tests.
import SwiftUI
import TPAuth
import TPDesign
import Testing
import UIKit

@testable import TPAccount

/// A SwiftUI view in a window of an iPhone's size, laid out and drawn.
@MainActor
private final class Hosted {
    let window: UIWindow
    let controller: UIHostingController<AnyView>

    init<V: View>(_ view: V, theme: ThemeID = .light, dynamicType: DynamicTypeSize = .large, size: CGSize = CGSize(width: 390, height: 844)) {
        controller = UIHostingController(
            rootView: AnyView(view.dopeTheme(theme).environment(\.dynamicTypeSize, dynamicType))
        )
        window = UIWindow(frame: CGRect(origin: .zero, size: size))
        window.rootViewController = controller
        window.makeKeyAndVisible()
        settle()
    }

    func settle() {
        controller.view.setNeedsLayout()
        controller.view.layoutIfNeeded()
        RunLoop.current.run(until: Date().addingTimeInterval(0.05))
        controller.view.layoutIfNeeded()
    }

    /// Lets the run loop turn (a `.task` fetching, a state change re-rendering).
    func wait(_ seconds: TimeInterval = 0.2) async {
        try? await Task.sleep(for: .seconds(seconds))
        settle()
    }

    var textFields: [UITextField] { Self.collect(UITextField.self, in: controller.view) }

    private static func collect<T: UIView>(_ type: T.Type, in view: UIView) -> [T] {
        (view as? T).map { [$0] } ?? [] + view.subviews.flatMap { collect(type, in: $0) }
    }
}

/// A view rendered to RGBA bytes on its theme's background, for comparing states (the bitmaps differ when the states do);
/// nothing for a view that draws nothing.
@MainActor
private func render<V: View>(_ view: V, theme: ThemeID = .light) -> [UInt8] {
    let content = view
        .dopeTheme(theme)
        .frame(width: 390)
        .background(theme.tokens.colors.background.color)
    let renderer = ImageRenderer(content: content)
    renderer.scale = 1
    guard let image = renderer.cgImage, image.width > 0, image.height > 1 else { return [] }
    var data = [UInt8](repeating: 0, count: image.width * image.height * 4)
    let context = CGContext(
        data: &data, width: image.width, height: image.height, bitsPerComponent: 8, bytesPerRow: image.width * 4,
        space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    )
    context?.draw(image, in: CGRect(x: 0, y: 0, width: image.width, height: image.height))
    return data
}

@MainActor
struct AccountViewsTests {
    private func flow(_ f: Fixture, route: AccountRoute = .signIn) async -> (AccountController, AccountFlowModel) {
        let controller = f.controller()
        await controller.start()
        return (controller, AccountFlowModel(controller: controller))
    }

    @Test func signInOffersTheCredentialFieldsToThePasswordManager() async throws {
        let f = Fixture()
        let (controller, _) = await flow(f)
        let host = Hosted(AccountFlow(controller: controller))
        await host.wait()
        let fields = host.textFields
        #expect(fields.count == 2, "an email and a password field")
        let email = try #require(fields.first { !$0.isSecureTextEntry })
        let password = try #require(fields.first { $0.isSecureTextEntry })
        #expect(email.textContentType == .username)
        #expect(email.keyboardType == .emailAddress)
        #expect(email.returnKeyType == .next)
        #expect(email.autocapitalizationType == .none)
        #expect(email.autocorrectionType == .no)
        #expect(password.textContentType == .password)
        #expect(password.returnKeyType == .done)
    }

    @Test func theSignedOutFlowIsEmptyWhileLoadingAndWhileSignedIn() async {
        let f = Fixture()
        let controller = f.controller()
        let loading = Hosted(AccountFlow(controller: controller))
        await loading.wait()
        #expect(loading.textFields.isEmpty)
        f.sessions.account = storedAccount
        f.ownerID = "u1"
        f.server.route("GET", "me", 200, meJSON(token: nil))
        await controller.start()
        await loading.wait()
        #expect(loading.textFields.isEmpty, "signed in: the flow draws only the background")
        await controller.signOut()
        await loading.wait()
        #expect(loading.textFields.count == 2, "signed out: the sign-in form")
    }

    @Test(arguments: [DynamicTypeSize.xSmall, .large, .accessibility5])
    func everyScreenLaysOutAtEveryTextSize(_ size: DynamicTypeSize) async {
        let f = Fixture()
        f.server.route("GET", "providers", 200, #"{"providers":["google","github","linkedin"]}"#)
        let (controller, flow) = await flow(f)
        await flow.loadProviders()
        let screens: [AnyView] = [
            AnyView(SignInScreen(controller: controller, flow: flow, lostSessionEmail: "a@b.co")),
            AnyView(SignUpScreen(controller: controller, flow: flow)),
            AnyView(ResetScreen(controller: controller, flow: flow)),
        ]
        for screen in screens {
            let host = Hosted(screen, dynamicType: size)
            await host.wait(0.1)
            #expect(!host.textFields.isEmpty)
            for field in host.textFields {
                let frame = field.convert(field.bounds, to: host.window)
                #expect(frame.minX >= 0 && frame.maxX <= host.window.bounds.width, "a field fits the screen's width")
            }
        }
    }

    @Test func theSignUpFieldsAskForANewPassword() async throws {
        let f = Fixture()
        let (controller, flow) = await flow(f)
        let host = Hosted(SignUpScreen(controller: controller, flow: flow))
        await host.wait()
        let password = try #require(host.textFields.first { $0.isSecureTextEntry })
        #expect(password.textContentType == .newPassword)
        #expect(password.returnKeyType == .done)
        let email = try #require(host.textFields.first { !$0.isSecureTextEntry })
        #expect(email.textContentType == .username)
    }

    @Test func theResetFieldIsAnEmailWithADoneKey() async throws {
        let f = Fixture()
        let (controller, flow) = await flow(f)
        let host = Hosted(ResetScreen(controller: controller, flow: flow))
        await host.wait()
        let field = try #require(host.textFields.first)
        #expect(host.textFields.count == 1)
        #expect(field.textContentType == .emailAddress)
        #expect(field.keyboardType == .emailAddress)
        #expect(field.returnKeyType == .done)
    }

    @Test func theCodeFieldTakesTheOneTimeCodeAutofillAndANumberPad() async throws {
        let model = CodeStepModel(newPassword: true, submit: { _, _ in .success(()) }, resend: { .success(()) })
        let host = Hosted(
            AccountPage { CodeStep(intro: "We sent a code", submitTitle: "Go", model: model) }
        )
        await host.wait()
        let fields = host.textFields
        let code = try #require(fields.first { !$0.isSecureTextEntry })
        #expect(code.textContentType == .oneTimeCode)
        #expect(code.keyboardType == .numberPad)
        #expect(code.returnKeyType == .next, "a step that also asks for a password moves on")
        let password = try #require(fields.first { $0.isSecureTextEntry })
        #expect(password.textContentType == .newPassword)
    }

    @Test func aCodeStepThatSubmitsByItselfHasADoneKey() async throws {
        let model = CodeStepModel(submit: { _, _ in .success(()) }, resend: { .success(()) })
        let host = Hosted(AccountPage { CodeStep(intro: "i", submitTitle: "Go", model: model) })
        await host.wait()
        let code = try #require(host.textFields.first)
        #expect(code.returnKeyType == .done)
    }

    @Test func aThemeChangesWhatIsDrawn() async {
        let f = Fixture()
        let controller = await f.signedInController()
        let light = render(AccountSection(controller: controller), theme: .light)
        let dark = render(AccountSection(controller: controller), theme: .dark)
        #expect(!light.isEmpty)
        #expect(light != dark)
    }

    @Test func theAccountSectionShowsNothingUnlessSignedIn() async {
        let f = Fixture()
        let controller = f.controller()
        await controller.start()
        #expect(render(AccountSection(controller: controller)).isEmpty)
        let signedIn = await f.signedInController()
        #expect(!render(AccountSection(controller: signedIn)).isEmpty)
    }
}
