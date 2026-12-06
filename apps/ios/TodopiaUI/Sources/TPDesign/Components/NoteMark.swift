// Port of apps/android/ui/src/main/kotlin/com/todopia/ui/NoteMark.kt (web/src/lib/ui/NoteMark.svelte)
import CoreGraphics
import SwiftUI

/// The mark of a note, in the place of a task's checkbox wherever a row shows one outside the calendar: the
/// checkbox's 18 pt box with two lines of text and a folded corner, in the muted ink. An image, not a control: a note
/// is never done. Named "Note" for VoiceOver (a key of the app's string catalog; English without one).
public struct NoteMark: View {
    public let size: CGFloat

    public init(size: CGFloat = 18) {
        self.size = size
    }

    @Environment(\.dope) private var dope

    public var body: some View {
        NoteShape()
            .stroke(
                dope.colors.mutedForeground.color,
                style: StrokeStyle(lineWidth: NoteShape.stroke * size / NoteShape.units, lineCap: .round, lineJoin: .round)
            )
            .frame(width: size, height: size)
            .accessibilityElement()
            .accessibilityLabel(Text("Note"))
            .accessibilityAddTraits(.isImage)
    }
}

/// The note's outline scaled from its 18-unit box into the rect: a 1.5 stroke, a folded bottom-right corner, two lines
/// of text.
nonisolated struct NoteShape: Shape {
    static let units: CGFloat = 18
    static let stroke: CGFloat = 1.5
    static let data =
        "M11.5 17.25H6A5.25 5.25 0 0 1 .75 12V6A5.25 5.25 0 0 1 6 .75h6A5.25 5.25 0 0 1 17.25 6v5.5z"
        + "V13a1.5 1.5 0 0 1 1.5-1.5h4.25M5 6h8M5 9.5h4.5"

    nonisolated(unsafe) static let path: CGPath = (try? SVGPath.parse(data)) ?? CGPath(rect: .zero, transform: nil)

    func path(in rect: CGRect) -> Path {
        let scale = CGAffineTransform(translationX: rect.minX, y: rect.minY)
            .scaledBy(x: rect.width / Self.units, y: rect.height / Self.units)
        return Path(Self.path).applying(scale)
    }
}
