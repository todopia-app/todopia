// A paste of rich text into the description (owner 2026-11-28): the Markdown the web writes for it, the text's own
// Markdown characters escaped, what Markdown cannot say dropped.
import Foundation
import Testing
@testable import TPEditor
import UIKit

@MainActor
struct RichPasteTests {
    private let body = UIFont.systemFont(ofSize: 15)

    private func run(_ text: String, _ attrs: [NSAttributedString.Key: Any] = [:]) -> NSAttributedString {
        var a = attrs
        if a[.font] == nil { a[.font] = body }
        return NSAttributedString(string: text, attributes: a)
    }

    @Test func marksBecomeMarkdown() {
        let rich = NSMutableAttributedString()
        rich.append(run("Plain, "))
        rich.append(run("bold", [.font: UIFont.boldSystemFont(ofSize: 15)]))
        rich.append(run(", "))
        rich.append(run("italic", [.font: UIFont.italicSystemFont(ofSize: 15)]))
        rich.append(run(", "))
        rich.append(run("gone", [.strikethroughStyle: NSUnderlineStyle.single.rawValue]))
        rich.append(run(", "))
        rich.append(run("code", [.font: UIFont.monospacedSystemFont(ofSize: 15, weight: .regular)]))
        rich.append(run(" and "))
        rich.append(run("a link", [.link: URL(string: "https://example.com")!]))
        #expect(markdown(fromRich: rich) == "Plain, **bold**, *italic*, ~~gone~~, `code` and [a link](https://example.com)")
    }

    @Test func spacesStayOutsideTheMarkers() {
        let rich = NSMutableAttributedString()
        rich.append(run("a"))
        rich.append(run(" bold ", [.font: UIFont.boldSystemFont(ofSize: 15)]))
        rich.append(run("b"))
        #expect(markdown(fromRich: rich) == "a **bold** b")
    }

    @Test func theTextsOwnMarkdownIsEscaped() {
        #expect(markdown(fromRich: run("2 * 3 = *six* [x] # tag")) == "2 \\* 3 = \\*six\\* \\[x\\] # tag")
        #expect(markdown(fromRich: run("# not a heading\n- not a bullet\n1. not a list")) == "\\# not a heading\n\\- not a bullet\n1\\. not a list")
    }

    @Test func listsAndHeadingsKeepTheirShape() {
        let list = NSMutableParagraphStyle()
        list.textLists = [NSTextList(markerFormat: .disc, options: 0)]
        let numbered = NSMutableParagraphStyle()
        numbered.textLists = [NSTextList(markerFormat: .decimal, options: 0)]
        let rich = NSMutableAttributedString()
        rich.append(run("Title\n", [.font: UIFont.boldSystemFont(ofSize: 26)]))
        rich.append(run("\t•\tfirst\n", [.paragraphStyle: list]))
        rich.append(run("\t1.\tone\n", [.paragraphStyle: numbered]))
        rich.append(run("after"))
        #expect(markdown(fromRich: rich) == "# Title\n- first\n1. one\nafter")
    }
}
