// Port of apps/android/feature/editor/src/main/kotlin/com/todopia/feature/editor/cover/CoverStrip.kt (web
// widgets/TaskEditor.svelte `.strip`, widgets/cover/CoverControls.svelte): the cover the task shows (its own, else its
// list's: the cards' rule) edge to edge at the top, compact or full height, under a top and a bottom scrim and the
// theme's dim, the stored focal point honoured; the cover's colour while the photo loads or when it cannot. "Use list
// cover" while the task's field hides or replaces its list's; "Change" when the host has a picker; the credit links the
// photographer and Unsplash (UTM, A18). Nothing without a shown cover.
import SwiftUI
import TPComponents
import TPDesign
import TPModel
import TPProto

struct CoverStrip: View {
    let model: EditorModel
    let full: Bool
    @Environment(\.dope) private var dope
    @ScaledMetric(relativeTo: .body) private var compactHeight: CGFloat = 120
    @ScaledMetric(relativeTo: .body) private var fullHeight: CGFloat = 200
    /// The app's photo loader, shared with the rows and the cards (one memory cache, one load per URL); nil paints the
    /// cover's colour only (previews, tests).
    @Environment(\.coverImages) private var images
    @State private var image: UIImage?

    var body: some View {
        if let cover = model.cover, let raw = coverUrl(cover, .editor) {
            let height = full ? fullHeight : compactHeight
            let stored = coverColor(cover.color)
            let fill = stored.alpha > 0 ? stored.color : dope.colors.muted.color
            ZStack(alignment: .bottom) {
                fill
                if let image {
                    GeometryReader { geo in
                        Image(uiImage: image)
                            .resizable()
                            .scaledToFill()
                            .frame(width: geo.size.width, height: geo.size.height)
                            .position(
                                x: geo.size.width / 2, y: geo.size.height / 2
                            )
                            .offset(focalOffset(image.size, geo.size, cover))
                            .clipped()
                    }
                    .transition(.opacity)
                }
                LinearGradient(
                    colors: [.black.opacity(0.35), .clear, .clear, .black.opacity(0.45)],
                    startPoint: .top, endPoint: .bottom
                )
                Color.black.opacity(Double(dope.shapes.coverDim))
                controls(cover)
            }
            .frame(height: height)
            .frame(maxWidth: .infinity)
            .clipped()
            .accessibilityElement(children: .contain)
            .accessibilityLabel(Text(verbatim: cover.authorName.isEmpty
                    ? EditorStrings.coverPhoto : EditorStrings.coverPhotoBy(cover.authorName)))
            .task(id: raw) {
                guard let images else { return }
                if let hit = images.cached(raw) {
                    image = hit
                    return
                }
                image = nil
                // Offline or refused: the colour stands in (the loader decides what is a fault).
                let loaded = await images.load(raw)
                withAnimation(.easeOut(duration: DopeMotion.baseSeconds)) { image = loaded }
            }
        }
    }

    /// The scaled-to-fill photo moved so the stored focal point stays in view (50 / 50 is the centre).
    private func focalOffset(_ photo: CGSize, _ box: CGSize, _ cover: PbTaskCover) -> CGSize {
        guard photo.width > 0, photo.height > 0 else { return .zero }
        let scale = max(box.width / photo.width, box.height / photo.height)
        let overflowX = photo.width * scale - box.width
        let overflowY = photo.height * scale - box.height
        let fx = Double(clampFocus(Int(cover.focusX))) / 100
        let fy = Double(clampFocus(Int(cover.focusY))) / 100
        return CGSize(width: overflowX * (0.5 - fx), height: overflowY * (0.5 - fy))
    }

    @ViewBuilder private func controls(_ cover: PbTaskCover) -> some View {
        let useList = model.canUseListCover
        HStack(alignment: .bottom, spacing: 6) {
            if cover.source == .unsplash && !cover.authorName.isEmpty {
                let credit = unsplashCredit(cover.authorName, cover.authorUsername)
                Credit(credit: credit)
            }
            Spacer(minLength: 0)
            if useList { StripChip(text: EditorStrings.useListCover) { model.useListCover() } }
            if let pick = model.actions.pickCover, let id = model.taskId {
                StripChip(text: EditorStrings.coverChange) { pick(id) }
            }
        }
        .padding(8)
    }
}

private struct StripChip: View {
    let text: String
    let action: () -> Void
    @Environment(\.dope) private var dope

    var body: some View {
        Button(action: action) {
            Text(verbatim: text)
                .dopeText(\.body)
                .foregroundStyle(.white)
                .lineLimit(1)
                .padding(.horizontal, 10)
                .frame(minHeight: 32)
                .background(Color.black.opacity(0.32), in: dope.shapes.control)
        }
        .buttonStyle(.pressFeedback)
    }
}

/// "Photo by <name> on Unsplash", both names links.
private struct Credit: View {
    let credit: CoverCredit

    var body: some View {
        var text = AttributedString(EditorStrings.coverCredit(credit.name))
        if let r = text.range(of: credit.name), let url = URL(string: credit.profile) { text[r].link = url }
        if let r = text.range(of: "Unsplash", options: .backwards), let url = URL(string: credit.unsplash) {
            text[r].link = url
        }
        return Text(text)
            .dopeText(\.small)
            .foregroundStyle(.white.opacity(0.9))
            .tint(.white)
            .shadow(color: .black.opacity(0.5), radius: 2)
            .lineLimit(2)
    }
}
