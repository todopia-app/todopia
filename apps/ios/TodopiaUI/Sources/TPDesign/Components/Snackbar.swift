// Port of apps/android/ui/src/main/kotlin/com/todopia/ui/Snackbar.kt
import Observation
import SwiftUI

/// One snackbar: a short `text`, optionally one action ("Undo"), shown for `duration`.
public struct SnackbarMessage: Identifiable, Equatable, Sendable {
    public static let defaultDuration = Duration.seconds(5)

    public let id = UUID()
    public let text: String
    public let actionLabel: String?
    public let duration: Duration

    public init(_ text: String, actionLabel: String? = nil, duration: Duration = SnackbarMessage.defaultDuration) {
        self.text = text
        self.actionLabel = actionLabel
        self.duration = duration
    }
}

public enum SnackbarResult: Sendable {
    case action, dismissed
}

/// The snackbar queue's state (the web's toast host): ``show(_:)`` suspends until the message's action was pressed or it
/// timed out or was dismissed. A new message replaces the one on screen, which then returns `.dismissed`. A cancelled
/// caller takes its message off the screen.
@MainActor @Observable
public final class SnackbarState {
    /// The message on screen, or nil.
    public private(set) var current: SnackbarMessage?

    @ObservationIgnored private let clock: any Clock<Duration>
    @ObservationIgnored private var pending: Pending?
    @ObservationIgnored private var timeout: Task<Void, Never>?

    private struct Pending {
        let id: SnackbarMessage.ID
        let continuation: CheckedContinuation<SnackbarResult, Never>
    }

    /// `clock` times the messages out (a test passes its own).
    public init(clock: any Clock<Duration> = ContinuousClock()) {
        self.clock = clock
    }

    @discardableResult
    public func show(_ message: SnackbarMessage) async -> SnackbarResult {
        finish(.dismissed)
        if Task.isCancelled { return .dismissed }
        return await withTaskCancellationHandler {
            await withCheckedContinuation { continuation in
                current = message
                pending = Pending(id: message.id, continuation: continuation)
                timeout = Task { [clock] in
                    try? await clock.sleep(for: message.duration)
                    guard !Task.isCancelled else { return }
                    self.finish(.dismissed, id: message.id)
                }
            }
        } onCancel: {
            Task { @MainActor in self.finish(.dismissed, id: message.id) }
        }
    }

    /// The action was pressed.
    public func performAction() {
        finish(.action)
    }

    /// Takes the message off the screen.
    public func dismiss() {
        finish(.dismissed)
    }

    /// Ends the message on screen (`id`: only that one: a timeout of a replaced message must not end its successor).
    private func finish(_ result: SnackbarResult, id: SnackbarMessage.ID? = nil) {
        guard let pending, id == nil || pending.id == id else { return }
        self.pending = nil
        current = nil
        timeout?.cancel()
        timeout = nil
        pending.continuation.resume(returning: result)
    }
}

/// Shows a state's message as a card at the host's bottom centre: the theme's `popover` surface, a hairline `border`,
/// interface text and an action chip; announced to VoiceOver. The host fills its parent's width: place it at the
/// bottom of the screen and above the insets it should clear.
public struct SnackbarHost: View {
    public let state: SnackbarState

    public init(state: SnackbarState) {
        self.state = state
    }

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    public var body: some View {
        let current = state.current
        ZStack(alignment: .bottom) {
            if let message = current {
                SnackbarCard(message: message, onAction: state.performAction)
                    .id(message.id) // a message that replaces another is a new view: announced and transitioned
                    .transition(.move(edge: .bottom).combined(with: .opacity))
                    .onAppear { AccessibilityNotification.Announcement(message.text).post() }
            }
        }
        .padding(.horizontal, 16)
        .frame(maxWidth: .infinity)
        .animation(DopeMotion(reduceMotion: reduceMotion).fast, value: current?.id)
    }
}

/// The snackbar's card: the message and its action chip.
struct SnackbarCard: View {
    /// From the action chip's face to the card's end: the gap its touch target leaves above and below the face.
    static let actionInset: CGFloat = 4 + (DopeMetrics.touchTarget - 32) / 2

    let message: SnackbarMessage
    let onAction: () -> Void
    @Environment(\.dope) private var dope

    var body: some View {
        let colors = dope.colors
        let shape = dope.shapes.lg
        HStack(spacing: 8) {
            Text(verbatim: message.text)
                .dopeText(\.body)
                .foregroundStyle(colors.popoverForeground.color)
                .fixedSize(horizontal: false, vertical: true)
            if let label = message.actionLabel {
                // A filled chip in medium weight: the action reads as a button, not as more of the message.
                Chip(action: onAction) {
                    Text(verbatim: label).dopeText(\.bodyMedium).foregroundStyle(colors.foreground.color)
                }
                .accessibilityIdentifier("snackbar.action")
            }
        }
        // The chip's face is 32 pt in a 44 pt target: 4 pt here and the target's 6 pt make 10 pt above and below its
        // face, so its end gets the same 10 pt.
        .padding(.leading, 16)
        .padding(.trailing, message.actionLabel == nil ? 16 : Self.actionInset)
        .padding(.vertical, 4)
        .frame(minHeight: DopeMetrics.touchTarget)
        .background(colors.popover.color, in: shape)
        .overlay { shape.strokeBorder(colors.border.color, lineWidth: 1) }
        .shadow(color: .black.opacity(0.18), radius: 8, y: 2)
        .frame(maxWidth: 512)
        .accessibilityElement(children: .contain)
    }
}
