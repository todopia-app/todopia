// The lifted task row's outline (owner 2026-11-28: the dragged row read as a stretched translucent strip): the native
// reorder's lift and drag previews are the row clipped to this shape, a rounded chip around the checkbox and the title
// only — the app's own compact task, as the web's and Android's drag ghosts — instead of the whole panel-wide row.
import SwiftUI
import TPComponents
import TPDesign

/// A rounded chip from the row's checkbox to the end of its title (never past the row). The title is measured when the
/// system asks for the preview's path (a lift), never per render.
nonisolated struct RowChip: Shape {
    /// Where the checkbox's touch box starts (`TreeIndent.taskLead`).
    let lead: CGFloat
    let title: String
    let text: DopeTextStyle
    let radius: CGFloat

    /// Room around the title: the checkbox's box and its gap before it, a margin after it (a theme's font may set it a
    /// little wider than the system font the measure uses).
    static let titleStart = DopeMetrics.touchTarget + 8
    static let titleEnd: CGFloat = 20

    func path(in rect: CGRect) -> Path {
        let measured = (title as NSString).size(withAttributes: [.font: text.uiFont(scaledFor: nil)]).width
        let x = min(lead + 2, rect.maxX)
        let end = min(rect.maxX - 6, lead + Self.titleStart + measured.rounded(.up) + Self.titleEnd)
        let chip = CGRect(x: x, y: rect.minY + 3, width: max(end - x, 0), height: max(rect.height - 6, 0))
        return Path(roundedRect: chip, cornerRadius: min(radius, chip.height / 2), style: .continuous)
    }
}
