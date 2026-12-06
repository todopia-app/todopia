// The calendar as the drop zone of a task carried from the Tasks panel (the wide layout: the Android landscape spec §4,
// Kotlin's `CalendarZone` and GestureLayer.kt's `enter` / `leave` / `dropIn`; the web's sidebar drop, M3b §6). The
// panel's row drag is the native reorder's system drag session (SwiftUI `List.onMove`, its item TPComponents'
// `TaskDrag`); a `UIDropInteraction` on the grid follows it over the calendar and feeds the `DragSession` a card's
// drag uses (`Press.carried`), so the ghost, the steps, the haptics, the edge loop and the one call on the drop are the
// calendar's own. Over the calendar the system's preview is hidden (the grid's ghost shows where the task lands); once
// it has been over the calendar, off it the preview is the task as a compact bar (`carriedChip`), never the row.
import TPComponents
import UIKit

@MainActor
final class CarriedDrop: NSObject, UIDropInteractionDelegate {
    private weak var view: CalendarGridView?
    private var interaction: UIDropInteraction?
    /// The task the calendar refused while it is over the grid (asked once per entry, not per move).
    private var refused: String?
    /// The carried task's look (the chip's), once the calendar has taken it.
    private var look: TaskLook?
    /// What the system preview shows now: nil the source's own (the row), else hidden or the chip.
    private var shown: Shown?

    private enum Shown { case hidden, chip }

    func attach(to v: CalendarGridView) {
        view = v
        let i = UIDropInteraction(delegate: self)
        v.addInteraction(i)
        interaction = i
    }

    func dropInteraction(_ interaction: UIDropInteraction, canHandle session: any UIDropSession) -> Bool {
        TaskDrag.taskId(in: session) != nil
    }

    func dropInteraction(_ interaction: UIDropInteraction, sessionDidEnter session: any UIDropSession) {
        refused = nil
    }

    func dropInteraction(_ interaction: UIDropInteraction, sessionDidUpdate session: any UIDropSession) -> UIDropProposal {
        guard let v = view, let id = TaskDrag.taskId(in: session), refused != id else {
            return UIDropProposal(operation: .forbidden)
        }
        guard let carried = v.carriedOver(id, at: session.location(in: v)) else {
            refused = id
            return UIDropProposal(operation: .forbidden)
        }
        look = carried.look
        show(.hidden, session, in: v)
        return UIDropProposal(operation: .move)
    }

    func dropInteraction(_ interaction: UIDropInteraction, sessionDidExit session: any UIDropSession) {
        guard let v = view else { return }
        v.carriedLeft()
        if look != nil { show(.chip, session, in: v) }
    }

    func dropInteraction(_ interaction: UIDropInteraction, performDrop session: any UIDropSession) {
        guard let v = view else { return }
        v.carriedDropped(at: session.location(in: v))
    }

    func dropInteraction(_ interaction: UIDropInteraction, sessionDidEnd session: any UIDropSession) {
        view?.carriedLeft()
        refused = nil
        look = nil
        shown = nil
    }

    /// The system preview of the session's items: hidden over the calendar, the task's chip off it.
    private func show(_ next: Shown, _ session: any UIDropSession, in v: CalendarGridView) {
        guard shown != next, let look else { return }
        shown = next
        let preview: () -> UIDragPreview? = switch next {
        case .hidden: { [weak v] in v?.hiddenPreview() }
        case .chip: { [weak v] in v?.carriedChip(look) }
        }
        for item in session.items { item.previewProvider = preview }
    }
}

extension CalendarGridView {
    /// A task carried from another surface is over the grid at `p`: the carried drag begins (once) or follows the
    /// pointer. Returns the task as the calendar takes it, nil when it does not (a note, a closed or gone task) or a
    /// gesture of the grid's own is under way.
    func carriedOver(_ task: String, at p: CGPoint) -> CarriedTask? {
        if let s = session {
            guard let c = s.carried, c.task == task else { return nil }
            gestures.move(to: p, in: self)
            return c
        }
        guard let c = actions.carried(task) else { return nil }
        lower()
        gestures.begin(DragSession(carrying: c, x: Double(p.x), y: Double(p.y), prefs: snapshot.prefs), in: self)
        gestures.move(to: p, in: self)
        return c
    }

    /// The carried task left the grid (or its drag ended elsewhere): its ghost goes, nothing is written.
    func carriedLeft() {
        guard session?.carried != nil else { return }
        gestures.end(drop: false, in: self)
    }

    /// The carried task released at `p`: the one call of the drop (or none where it changes nothing).
    func carriedDropped(at p: CGPoint) {
        guard session?.carried != nil else { return }
        gestures.move(to: p, in: self)
        gestures.end(drop: true, in: self)
    }

    /// No preview: the grid's ghost stands for the task while it is over the calendar.
    func hiddenPreview() -> UIDragPreview {
        let v = UIView(frame: CGRect(x: 0, y: 0, width: 1, height: 1))
        v.backgroundColor = .clear
        let p = UIDragPreviewParameters()
        p.backgroundColor = .clear
        p.visiblePath = UIBezierPath(rect: .zero)
        p.shadowPath = UIBezierPath(rect: .zero)
        return UIDragPreview(view: v, parameters: p)
    }

    /// The carried task as a compact bar (the all-day lane's: its colour edge, checkbox and title) on the page's ground,
    /// rounded; the system adds its lift shadow.
    func carriedChip(_ look: TaskLook) -> UIDragPreview {
        let (ground, frame) = chipView(look)
        let p = UIDragPreviewParameters()
        p.backgroundColor = .clear
        p.visiblePath = UIBezierPath(roundedRect: frame, cornerRadius: paint.style.cardRadius)
        return UIDragPreview(view: ground, parameters: p)
    }

    /// The drag's task beyond the calendar's edge, handed over to another surface (nil: back over the calendar, or the
    /// drag ended): the grid's ghost hides and the task's chip follows the finger over the window, faded where no place
    /// takes it. The chip is made once per hand-over; a move only sets its centre.
    func showHandedOver(_ next: HandedOver?) {
        let was = handedOver
        handedOver = next
        guard let next, let window else {
            floatingChip?.removeFromSuperview()
            floatingChip = nil
            if was != nil { placeOverlays() }
            return
        }
        let chip: UIView
        if let c = floatingChip, c.superview === window, was?.look == next.look {
            chip = c
        } else {
            floatingChip?.removeFromSuperview()
            let (ground, frame) = chipView(next.look)
            let lift = UIView(frame: frame)
            lift.isUserInteractionEnabled = false
            lift.layer.shadowColor = UIColor.black.cgColor
            lift.layer.shadowOpacity = 0.22
            lift.layer.shadowRadius = 10
            lift.layer.shadowOffset = CGSize(width: 0, height: 4)
            lift.layer.shadowPath = UIBezierPath(roundedRect: frame, cornerRadius: paint.style.cardRadius).cgPath
            lift.addSubview(ground)
            lift.accessibilityElementsHidden = true
            window.addSubview(lift)
            floatingChip = lift
            chip = lift
        }
        chip.center = window.convert(next.at, from: nil)
        chip.alpha = next.hover == .target ? 1 : 0.55
        if was == nil { placeOverlays() }
    }

    /// The task as a compact bar on the page's ground, rounded: the carried task's preview and the handed-over chip.
    private func chipView(_ look: TaskLook) -> (UIView, CGRect) {
        let style = paint.style
        let height = max(CGFloat(metrics.barHeight), 32)
        let chrome = style.cardEdge + BarView.contentPad + style.checkBox + 2 * BarView.gap
        let width = min(max(paint.width(look.title, font: paint.titleFont) + chrome + 4, 120), 280).rounded(.up)
        let frame = CGRect(x: 0, y: 0, width: width, height: height)
        let ground = UIView(frame: frame)
        ground.backgroundColor = paint.background
        ground.layer.cornerRadius = style.cardRadius
        ground.layer.cornerCurve = .continuous
        ground.clipsToBounds = true
        let bar = BarView(frame: frame)
        let model = CalendarBar(
            key: "carried", task: "carried", from: 0, to: 0, lane: 0, startCol: 0, span: 1, look: look, label: look.title
        )
        bar.configure(model, checked: false, paint: paint)
        bar.isHidden = false
        ground.addSubview(bar)
        return (ground, frame)
    }
}

/// A calendar drag's task handed over beyond the calendar's edge: its look, the finger in window coordinates and what
/// the zone under it makes of it.
struct HandedOver: Equatable {
    var look: TaskLook
    var at: CGPoint
    var hover: ZoneHover
}
