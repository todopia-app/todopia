// The calendar grid for SwiftUI (no Kotlin source: Android's CalendarScreen is a composable; here the UIKit grid is
// wrapped once, ADR 0047's calendar decision). The rest of the app is SwiftUI; the grid stays UIKit for 120 Hz
// scrolling, the pinch of the time axis and the long-press drag with edge paging.
public import SwiftUI
public import TPComponents
import TPCore
import TPDesign

/// `CalendarGridView` in SwiftUI. `viewState` is what the host restores (the span, the first day, the zoom, the
/// header's lanes); the grid reports its own through `actions.viewStateChanged` and ignores that same value coming back.
public struct CalendarGrid: UIViewRepresentable {
    public var snapshot: CalendarSnapshot
    public var style: CalendarStyle
    public var viewState: CalendarViewState
    public var actions: CalendarActions
    public var strings: CalendarStrings
    public var coverImage: ((URL) -> UIImage?)?
    /// How many cover photos the host has loaded so far: a new count shows the photos that arrived since
    /// (`CalendarGridView.setCoversRevision`; a finished load changes no snapshot).
    public var coversRevision: Int
    /// The surfaces a card or bar dragged beyond the calendar's edge hands its task over to (the shell's, in the wide
    /// layout: the Tasks panel); nil: none.
    public var dropZones: TaskDropZones?
    /// The hidden night shown open on this device (spec 2026-11-30 §2: the host's transient state; the grid reports its
    /// own changes through `actions.nightOpenChanged`).
    public var nightOpen: Bool
    /// The last reveal asked for ("Show in calendar"): a hidden item opens the night (spec §6).
    public var reveal: CalendarReveal?

    public init(
        snapshot: CalendarSnapshot,
        style: CalendarStyle = .standard,
        viewState: CalendarViewState = CalendarViewState(),
        strings: CalendarStrings = CalendarStrings(),
        actions: CalendarActions = CalendarActions(),
        coverImage: ((URL) -> UIImage?)? = nil,
        coversRevision: Int = 0,
        dropZones: TaskDropZones? = nil,
        nightOpen: Bool = false,
        reveal: CalendarReveal? = nil
    ) {
        self.snapshot = snapshot
        self.style = style
        self.viewState = viewState
        self.strings = strings
        self.actions = actions
        self.coverImage = coverImage
        self.coversRevision = coversRevision
        self.dropZones = dropZones
        self.nightOpen = nightOpen
        self.reveal = reveal
    }

    public func makeUIView(context: Context) -> CalendarGridView {
        let v = CalendarGridView(snapshot: snapshot, style: style, viewState: viewState)
        v.actions = actions
        v.strings = strings
        v.coverImage = coverImage
        v.dropZones = dropZones
        v.dope = context.environment.dope
        return v
    }

    public func updateUIView(_ v: CalendarGridView, context: Context) {
        // The callbacks this raises write the host's state: they run after SwiftUI's update, not inside it.
        v.applyHostUpdate {
            v.actions = actions
            v.dope = context.environment.dope
            v.coverImage = coverImage
            v.dropZones = dropZones
            v.strings = strings
            v.setStyle(style)
            v.setSnapshot(snapshot)
            v.setNightOpen(nightOpen)
            v.setCoversRevision(coversRevision)
            v.setViewState(viewState)
            v.reveal(reveal)
        }
    }
}

/// The demo week with its interactions applied in memory (previews: a drop moves the card, a tap toggles it).
struct CalendarDemoHost: View {
    @State private var snapshot = CalendarDemo.snapshot()
    @State private var view = CalendarViewState(span: 3)
    @State private var month = ""

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Text(month).font(.headline)
                Spacer()
                Picker("Days", selection: $view.span) {
                    Text("Day").tag(1)
                    Text("3 days").tag(3)
                    Text("Week").tag(7)
                }
                .pickerStyle(.segmented)
                .frame(width: 200)
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 8)
            CalendarGrid(snapshot: snapshot, viewState: view, actions: actions, coverImage: { _ in Self.photo })
        }
    }

    private var actions: CalendarActions {
        CalendarActions(
            toggle: { item in
                snapshot = Self.toggled(snapshot, item)
            },
            move: { item, move in
                guard case let .card(c) = item, case let .timed(sd, sm, ed, em) = move.span, sd == ed else { return }
                snapshot = Self.moved(snapshot, c, day: sd, start: sm, end: em)
            },
            visibleDaysChanged: { days in
                month = formatMonthSpan(days.lowerBound, days.upperBound, Locale(identifier: "en_US"))
            },
            viewStateChanged: { s in view = s }
        )
    }

    static func toggled(_ s: CalendarSnapshot, _ item: CalendarItem) -> CalendarSnapshot {
        var s = s
        guard case let .card(c) = item, var day = s.days[c.day], let i = day.cards.firstIndex(where: { $0.key == c.key }) else { return s }
        day.cards[i].state.done.toggle()
        s.days[c.day] = day
        return s
    }

    static func moved(_ s: CalendarSnapshot, _ c: CalendarCard, day: EpochDay, start: Int, end: Int) -> CalendarSnapshot {
        var s = s
        s.days[c.day]?.cards.removeAll { $0.key == c.key }
        var moved = c
        moved.day = day
        moved.startMin = start
        moved.endMin = end
        moved.column = 0
        moved.columns = 1
        let ends = formatTimeRange(start, end, hour12: s.prefs.hour12)
        moved.start = ends.start
        moved.end = ends.end
        var target = s.days[day] ?? CalendarDay(day: day, cards: [])
        target.cards.append(moved)
        s.days[day] = target
        return s
    }

    /// A stand-in photo for the demo's covered card.
    static let photo: UIImage = {
        let r = UIGraphicsImageRenderer(size: CGSize(width: 120, height: 80))
        return r.image { ctx in
            let colors = [UIColor.systemOrange.cgColor, UIColor.systemPink.cgColor] as CFArray
            if let g = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: colors, locations: [0, 1]) {
                ctx.cgContext.drawLinearGradient(g, start: .zero, end: CGPoint(x: 120, y: 80), options: [])
            }
        }
    }()
}

#Preview("Calendar — 3 days") {
    CalendarDemoHost()
}

#Preview("Calendar — week, dark") {
    CalendarGrid(snapshot: CalendarDemo.snapshot(), viewState: CalendarViewState(span: 7))
        .preferredColorScheme(.dark)
}
