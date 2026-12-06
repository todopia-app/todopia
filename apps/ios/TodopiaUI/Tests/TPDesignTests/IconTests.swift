import SwiftUI
import Testing
import UIKit

@testable import TPDesign

struct IconTests {
    @Test(arguments: DopeIcon.allCases)
    func everyIconParsesToANonEmptyPathInsideTheFeatherBox(icon: DopeIcon) throws {
        #expect(!icon.paths.isEmpty)
        for data in icon.paths {
            let path = try SVGPath.parse(data)
            #expect(!path.isEmpty, "\(icon.featherName): \(data)")
        }
        let box = icon.cgPath.boundingBoxOfPath
        #expect(!icon.cgPath.isEmpty)
        // The Feather box is 24 units; a stroke's half width may reach past a path on the edge, the path itself not.
        let bounds = CGRect(x: 0, y: 0, width: DopeIcon.viewport, height: DopeIcon.viewport)
        #expect(bounds.insetBy(dx: -1e-3, dy: -1e-3).contains(box), "\(icon.featherName): \(box)")
        #expect(box.width > 0 || box.height > 0)
    }

    @Test func iconNamesAreUniqueFeatherNames() {
        let names = DopeIcon.allCases.map(\.featherName)
        #expect(Set(names).count == names.count)
        for name in names { #expect(!name.isEmpty && name == name.lowercased()) }
        #expect(DopeIcon.moreHorizontal.featherName == "more-horizontal")
        #expect(DopeIcon.trash2.featherName == "trash-2")
        #expect(DopeIcon.repeat.featherName == "repeat")
    }

    @Test func thePathIsCachedAndTheSameForEveryCaller() {
        #expect(DopeIcon.check.cgPath === DopeIcon.check.cgPath)
        #expect(DopeIcon.check.path.boundingRect.width > 0)
    }

    @Test func theShapeScalesTheFeatherBoxIntoItsRect() {
        let side = 48.0
        let drawn = IconShape(.chevronRight).path(in: CGRect(x: 10, y: 20, width: side, height: side))
        let base = DopeIcon.chevronRight.cgPath.boundingBoxOfPath
        let scale = side / DopeIcon.viewport
        let box = drawn.cgPath.boundingBoxOfPath
        #expect(abs(box.minX - (10 + base.minX * scale)) < 1e-3)
        #expect(abs(box.minY - (20 + base.minY * scale)) < 1e-3)
        #expect(abs(box.width - base.width * scale) < 1e-3)
    }

    @Test func theStrokeIsFeathersTwoUnitsScaledWithRoundEnds() {
        let style = DopeIcon.strokeStyle(size: 18)
        #expect(abs(style.lineWidth - 1.5) < 1e-9)
        #expect(style.lineCap == .round && style.lineJoin == .round)
        #expect(abs(DopeIcon.strokeStyle(size: 24).lineWidth - 2) < 1e-9)
    }

    @Test func theUIKitImageIsATemplateOfTheRequestedSizeAndHasInk() {
        let image = DopeIcon.plus.image(pointSize: 18, scale: 3)
        #expect(image.size == CGSize(width: 18, height: 18))
        #expect(image.scale == 3)
        #expect(image.renderingMode == .alwaysTemplate)
        #expect(DopeIcon.plus.image(pointSize: 18, scale: 3) === image, "rendered once")
        #expect(inkedPixels(of: image) > 20)
        #expect(DopeIcon.plus.image(pointSize: 18, scale: 2) !== image)
    }

    @Test func differentIconsDrawDifferentPixels() {
        #expect(pixels(of: DopeIcon.check.image(pointSize: 24, scale: 1)) != pixels(of: DopeIcon.x.image(pointSize: 24, scale: 1)))
    }

    private func pixels(of image: UIImage) -> [UInt8] {
        guard let cg = image.cgImage else { return [] }
        var data = [UInt8](repeating: 0, count: cg.width * cg.height * 4)
        let context = CGContext(
            data: &data, width: cg.width, height: cg.height, bitsPerComponent: 8, bytesPerRow: cg.width * 4,
            space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
        )
        context?.draw(cg, in: CGRect(x: 0, y: 0, width: cg.width, height: cg.height))
        return data
    }

    private func inkedPixels(of image: UIImage) -> Int {
        let data = pixels(of: image)
        return stride(from: 3, to: data.count, by: 4).filter { data[$0] > 0 }.count
    }
}
