// What a paste into the description writes (owner 2026-11-28: paste of Markdown text and of rich text): the field's own
// copy pastes its Markdown source; rich text (HTML, RTF: a copy from Safari, Notes, Mail) becomes the Markdown the web
// writes for it — bold, italic, strikethrough, code, links, lists, headings — with the text's own Markdown characters
// escaped, as the web's TipTap does for pasted HTML (what it has no syntax for, colours and underline, is dropped);
// plain text is Markdown as typed.
import UIKit
import UniformTypeIdentifiers

/// The rich text types a paste reads, in order of preference.
nonisolated let richPasteTypes = [UTType.html.identifier, UTType.rtf.identifier, UTType.flatRTFD.identifier]

/// The Markdown a paste of `pb` writes, or nil when it holds no text.
@MainActor
func pastedMarkdown(_ pb: UIPasteboard) -> String? {
    if let s = pb.value(forPasteboardType: markdownPasteboardType) as? String { return s }
    if let d = pb.data(forPasteboardType: markdownPasteboardType), let s = String(data: d, encoding: .utf8) { return s }
    for type in richPasteTypes {
        guard let data = pb.data(forPasteboardType: type) else { continue }
        let kind: NSAttributedString.DocumentType = type == UTType.html.identifier ? .html : type == UTType.rtf.identifier ? .rtf : .rtfd
        var options: [NSAttributedString.DocumentReadingOptionKey: Any] = [.documentType: kind]
        if kind == .html { options[.characterEncoding] = String.Encoding.utf8.rawValue }
        if let rich = try? NSAttributedString(data: data, options: options, documentAttributes: nil) {
            let md = markdown(fromRich: rich)
            if !md.isEmpty { return md }
        }
    }
    return pb.string
}

nonisolated private let inlineEscapes = Set("\\`*_[]~".unicodeScalars)
nonisolated private let blockStartRX = RX("^(#{1,6}[ \\t]|>|[-+*][ \\t]|[0-9]+[.)][ \\t])")
nonisolated private let listMarkerRX = RX("^[ \\t]*(?:[•◦▪‣⁃∙·\\-–*]|[0-9]+[.)]|[a-zA-Z][.)])[ \\t]+")

/// `text` with the characters Markdown would read as marks escaped (`\*`).
nonisolated func escapeMarkdownInline(_ text: String) -> String {
    var out = ""
    for scalar in text.unicodeScalars {
        if inlineEscapes.contains(scalar) { out += "\\" }
        out.unicodeScalars.append(scalar)
    }
    return out
}

/// `line` with a leading block marker escaped (`\# not a heading`, `1\. not an item`), as the web writes it.
nonisolated private func escapeLineStart(_ line: String) -> String {
    guard let m = blockStartRX.first(line) else { return line }
    let marker = m.value
    if let digitsEnd = marker.firstIndex(where: { $0 == "." || $0 == ")" }), marker.first?.isNumber == true {
        return String(line[..<digitsEnd]) + "\\" + String(line[digitsEnd...])
    }
    return "\\" + line
}

/// One run of a rich paragraph: its text and marks.
nonisolated private struct RichRun {
    var text: String
    var bold = false
    var italic = false
    var strike = false
    var code = false
    var link: String?

    func sameMarks(_ o: RichRun) -> Bool {
        bold == o.bold && italic == o.italic && strike == o.strike && code == o.code && link == o.link
    }
}

/// The Markdown of rich text: a line per paragraph, the marks of its runs, a list item's marker from its paragraph's
/// text list, a heading from a bold paragraph larger than the text around it.
nonisolated func markdown(fromRich rich: NSAttributedString) -> String {
    let ns = rich.string as NSString
    guard ns.length > 0 else { return "" }
    // The body size: the size most of the text has.
    var sizes: [CGFloat: Int] = [:]
    rich.enumerateAttribute(.font, in: NSRange(location: 0, length: ns.length)) { v, r, _ in
        if let f = v as? UIFont { sizes[f.pointSize, default: 0] += r.length }
    }
    let body = sizes.max { $0.value < $1.value }?.key ?? 15
    var lines: [String] = []
    var start = 0
    while start <= ns.length {
        var end = start
        while end < ns.length, let c = Unicode.Scalar(ns.character(at: end)), !CharacterSet.newlines.contains(c) { end += 1 }
        let range = NSRange(location: start, length: end - start)
        lines.append(paragraphMarkdown(rich, range, body: body))
        if end >= ns.length { break }
        start = end + 1
    }
    while lines.last?.isEmpty == true { lines.removeLast() }
    while lines.first?.isEmpty == true { lines.removeFirst() }
    return lines.joined(separator: "\n")
}

nonisolated private func paragraphMarkdown(_ rich: NSAttributedString, _ range: NSRange, body: CGFloat) -> String {
    guard range.length > 0 else { return "" }
    let style = rich.attribute(.paragraphStyle, at: range.location, effectiveRange: nil) as? NSParagraphStyle
    let lists = style?.textLists ?? []
    var runs: [RichRun] = []
    var largest: CGFloat = 0
    var allBold = true
    rich.enumerateAttributes(in: range) { attrs, r, _ in
        let text = (rich.string as NSString).substring(with: r)
        let font = attrs[.font] as? UIFont
        let traits = font?.fontDescriptor.symbolicTraits ?? []
        var run = RichRun(text: text)
        run.bold = traits.contains(.traitBold)
        run.italic = traits.contains(.traitItalic)
        run.code = traits.contains(.traitMonoSpace)
        run.strike = (attrs[.strikethroughStyle] as? Int ?? 0) != 0
        if let url = attrs[.link] as? URL { run.link = url.absoluteString } else if let s = attrs[.link] as? String { run.link = s }
        if !text.allSatisfy(\.isWhitespace) {
            largest = max(largest, font?.pointSize ?? body)
            allBold = allBold && run.bold
        }
        if let last = runs.last, last.sameMarks(run) {
            runs[runs.count - 1].text += text
        } else {
            runs.append(run)
        }
    }
    var lead = ""
    if !lists.isEmpty {
        // The import writes the list's marker into the text (`\t•\t`): it goes, the Markdown marker replaces it.
        if let first = runs.first, let m = listMarkerRX.first(first.text) {
            runs[0].text = (first.text as NSString).substring(from: m.length)
        }
        let ordered = lists.last?.markerFormat.rawValue.contains("decimal") == true
        lead = String(repeating: "  ", count: lists.count - 1) + (ordered ? "1. " : "- ")
    } else if allBold && largest >= body * 1.15 {
        lead = largest >= body * 1.6 ? "# " : largest >= body * 1.3 ? "## " : "### "
        for k in runs.indices { runs[k].bold = false }
    }
    var out = ""
    for run in runs {
        // Spaces around a marked run stay outside its markers (`** a**` is no bold).
        let text = run.text.replacingOccurrences(of: "\u{2028}", with: " ")
        let core = text.trimmingCharacters(in: .whitespaces)
        guard !core.isEmpty else {
            out += text
            continue
        }
        let before = String(text.prefix { $0 == " " || $0 == "\t" })
        let after = String(text.reversed().prefix { $0 == " " || $0 == "\t" })
        var inner = run.code ? core.replacingOccurrences(of: "`", with: "'") : escapeMarkdownInline(core)
        if run.code { inner = "`" + inner + "`" }
        if run.strike { inner = "~~" + inner + "~~" }
        if run.italic && !run.code { inner = "*" + inner + "*" }
        if run.bold && !run.code { inner = "**" + inner + "**" }
        if let link = run.link, isOpenableLink(link) { inner = "[" + inner + "](" + link + ")" }
        out += before + inner + after
    }
    if lead.isEmpty { return escapeLineStart(out) }
    return lead + out
}
