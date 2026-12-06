// The lock screen's mark (TodopiaMark): the eyes are holes, and the add form's ＋ sits apart from the pad in its notch,
// so the glyph reads in one colour.
import SwiftUI
import Testing
@testable import TPWidgetsUI

struct TodopiaMarkTests {
    private let rect = CGRect(x: 0, y: 0, width: 100, height: 100)

    private func filled(_ mark: TodopiaMark, _ x: CGFloat, _ y: CGFloat) -> Bool {
        mark.path(in: rect).contains(CGPoint(x: x, y: y), eoFill: true)
    }

    @Test func theEyesAreHolesInThePad() {
        let mark = TodopiaMark()
        #expect(filled(mark, 25, 30)) // the pad
        for x in TodopiaMark.eyeXs {
            #expect(!filled(mark, x, TodopiaMark.eyeTop + TodopiaMark.eyeHeight / 2))
        }
        for x in TodopiaMark.ringXs {
            #expect(filled(mark, x, TodopiaMark.ringTop + TodopiaMark.ringHeight / 2))
        }
    }

    @Test func theAddFormsPlusSitsInItsNotchApartFromThePad() {
        let mark = TodopiaMark(plus: true)
        let g = TodopiaMark.self
        #expect(filled(mark, g.notchX, g.notchY)) // the ＋'s centre is filled, not a hole
        #expect(filled(mark, g.notchX + g.plusArm - 1, g.notchY))
        // Between the ＋ and the notch's edge: the wallpaper.
        let gap = (g.plusArm + g.notchRadius) / 2
        #expect(!filled(mark, g.notchX - gap * 0.7, g.notchY - gap * 0.7))
        // The ＋'s farthest corner stays inside the notch.
        let corner = (g.plusArm * g.plusArm + g.plusThickness * g.plusThickness / 4).squareRoot()
        #expect(corner < g.notchRadius)
        // The notch meets the pad's right and bottom edges inside them.
        #expect(g.notchRightY > g.top + g.radius && g.notchBottomX > g.left + g.radius)
    }
}
