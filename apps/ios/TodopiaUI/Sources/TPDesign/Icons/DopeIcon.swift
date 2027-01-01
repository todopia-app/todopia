// Port of apps/android/ui/src/main/kotlin/com/todopia/ui/icons/DopeIcons.kt
// The Feather icons the app draws (feather-icons 4.29, MIT, Copyright (c) 2013-2023 Cole Bemis, the same 24 x 24
// stroke-2 icons as the web's icons.ts) and a few Feather lacks in its style (after Lucide, ISC, Copyright (c) Lucide
// Contributors). The path data is the Kotlin file's, case by case; `DopeIconParityTests` fails while they disagree.

/// A Feather icon the app draws: stroke-only paths on a 24 x 24 box (stroke 2, round caps and joins). Draw it with
/// ``Icon`` (SwiftUI) or ``DopeIcon/image(pointSize:scale:)`` (UIKit).
public nonisolated enum DopeIcon: String, CaseIterable, Sendable {
    case check
    case x
    case plus
    case moreHorizontal
    case chevronDown
    case chevronUp
    case chevronLeft
    case chevronRight
    case calendar
    case search
    case `repeat`
    case paperclip
    case settings
    case trash2
    case flag
    case bell
    case tag
    case maximize2
    case minimize2
    case list
    case inbox
    case clock
    case archive
    case rotateCcw
    case sun
    case moon
    case menu
    case edit2
    case copy
    case arrowLeft
    case bold
    case italic
    case checkSquare
    case code
    case link
    case user
    case info
    case smartphone
    case strikethrough
    case listOrdered
    case textQuote
    case indent
    case outdent
    case sidebar
    case sidebarOpen
    case chevronsDownUp
    case chevronsUpDown
    case palette

    /// The Feather name (`more-horizontal`), the web's icon name.
    public var featherName: String {
        switch self {
        case .check: "check"
        case .x: "x"
        case .plus: "plus"
        case .moreHorizontal: "more-horizontal"
        case .chevronDown: "chevron-down"
        case .chevronUp: "chevron-up"
        case .chevronLeft: "chevron-left"
        case .chevronRight: "chevron-right"
        case .calendar: "calendar"
        case .search: "search"
        case .`repeat`: "repeat"
        case .paperclip: "paperclip"
        case .settings: "settings"
        case .trash2: "trash-2"
        case .flag: "flag"
        case .bell: "bell"
        case .tag: "tag"
        case .maximize2: "maximize-2"
        case .minimize2: "minimize-2"
        case .list: "list"
        case .inbox: "inbox"
        case .clock: "clock"
        case .archive: "archive"
        case .rotateCcw: "rotate-ccw"
        case .sun: "sun"
        case .moon: "moon"
        case .menu: "menu"
        case .edit2: "edit-2"
        case .copy: "copy"
        case .arrowLeft: "arrow-left"
        case .bold: "bold"
        case .italic: "italic"
        case .checkSquare: "check-square"
        case .code: "code"
        case .link: "link"
        case .user: "user"
        case .info: "info"
        case .smartphone: "smartphone"
        case .strikethrough: "strikethrough"
        case .listOrdered: "list-ordered"
        case .textQuote: "text-quote"
        case .indent: "indent"
        case .outdent: "outdent"
        case .sidebar: "sidebar"
        case .sidebarOpen: "sidebar-open"
        case .chevronsDownUp: "chevrons-down-up"
        case .chevronsUpDown: "chevrons-up-down"
        case .palette: "palette"
        }
    }

    /// The SVG path data (`d` attributes), each stroked on its own.
    public var paths: [String] {
        switch self {
        case .check: ["M20 6L9 17L4 12"]
        case .x: ["M18 6L6 18", "M6 6L18 18"]
        case .plus: ["M12 5L12 19", "M5 12L19 12"]
        case .moreHorizontal:
            [
                "M11 12a1 1 0 1 0 2 0a1 1 0 1 0 -2 0Z",
                "M18 12a1 1 0 1 0 2 0a1 1 0 1 0 -2 0Z",
                "M4 12a1 1 0 1 0 2 0a1 1 0 1 0 -2 0Z",
            ]
        case .chevronDown: ["M6 9L12 15L18 9"]
        case .chevronUp: ["M18 15L12 9L6 15"]
        case .chevronLeft: ["M15 18L9 12L15 6"]
        case .chevronRight: ["M9 18L15 12L9 6"]
        case .calendar:
            [
                "M5 4H19a2 2 0 0 1 2 2V20a2 2 0 0 1 -2 2H5a2 2 0 0 1 -2 -2V6a2 2 0 0 1 2 -2Z",
                "M16 2L16 6",
                "M8 2L8 6",
                "M3 10L21 10",
            ]
        case .search: ["M3 11a8 8 0 1 0 16 0a8 8 0 1 0 -16 0Z", "M21 21L16.65 16.65"]
        case .`repeat`: ["M17 1L21 5L17 9", "M3 11V9a4 4 0 0 1 4-4h14", "M7 23L3 19L7 15", "M21 13v2a4 4 0 0 1-4 4H3"]
        case .paperclip:
            [
                "M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48",
            ]
        case .settings:
            [
                "M9 12a3 3 0 1 0 6 0a3 3 0 1 0 -6 0Z",
                "M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z",
            ]
        case .trash2:
            [
                "M3 6L5 6L21 6",
                "M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2",
                "M10 11L10 17",
                "M14 11L14 17",
            ]
        case .flag: ["M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z", "M4 22L4 15"]
        case .bell: ["M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9", "M13.73 21a2 2 0 0 1-3.46 0"]
        case .tag: ["M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z", "M7 7L7.01 7"]
        case .maximize2: ["M15 3L21 3L21 9", "M9 21L3 21L3 15", "M21 3L14 10", "M3 21L10 14"]
        case .minimize2: ["M4 14L10 14L10 20", "M20 10L14 10L14 4", "M14 10L21 3", "M3 21L10 14"]
        case .list: ["M8 6L21 6", "M8 12L21 12", "M8 18L21 18", "M3 6L3.01 6", "M3 12L3.01 12", "M3 18L3.01 18"]
        case .inbox:
            [
                "M22 12L16 12L14 15L10 15L8 12L2 12",
                "M5.45 5.11L2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z",
            ]
        case .clock: ["M2 12a10 10 0 1 0 20 0a10 10 0 1 0 -20 0Z", "M12 6L12 12L16 14"]
        case .archive: ["M21 8L21 21L3 21L3 8", "M1 3H23V8H1Z", "M10 12L14 12"]
        case .rotateCcw: ["M1 4L1 10L7 10", "M3.51 15a9 9 0 1 0 2.13-9.36L1 10"]
        case .sun:
            [
                "M7 12a5 5 0 1 0 10 0a5 5 0 1 0 -10 0Z",
                "M12 1L12 3",
                "M12 21L12 23",
                "M4.22 4.22L5.64 5.64",
                "M18.36 18.36L19.78 19.78",
                "M1 12L3 12",
                "M21 12L23 12",
                "M4.22 19.78L5.64 18.36",
                "M18.36 5.64L19.78 4.22",
            ]
        case .moon: ["M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"]
        case .menu: ["M3 12L21 12", "M3 6L21 6", "M3 18L21 18"]
        case .edit2: ["M17 3a2.828 2.828 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z"]
        case .copy:
            [
                "M11 9H20a2 2 0 0 1 2 2V20a2 2 0 0 1 -2 2H11a2 2 0 0 1 -2 -2V11a2 2 0 0 1 2 -2Z",
                "M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1",
            ]
        case .arrowLeft: ["M19 12L5 12", "M12 19L5 12L12 5"]
        case .bold: ["M6 4h8a4 4 0 0 1 4 4 4 4 0 0 1-4 4H6z", "M6 12h9a4 4 0 0 1 4 4 4 4 0 0 1-4 4H6z"]
        case .italic: ["M19 4L10 4", "M14 20L5 20", "M15 4L9 20"]
        case .checkSquare: ["M9 11L12 14L22 4", "M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"]
        case .code: ["M16 18L22 12L16 6", "M8 6L2 12L8 18"]
        case .link:
            [
                "M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71",
                "M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71",
            ]
        case .user:
            [
                "M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2",
                "M8 7a4 4 0 1 0 8 0a4 4 0 1 0 -8 0Z",
            ]
        case .info:
            [
                "M2 12a10 10 0 1 0 20 0a10 10 0 1 0 -20 0Z",
                "M12 16L12 12",
                "M12 8L12.01 8",
            ]
        case .smartphone:
            [
                "M7 2H17a2 2 0 0 1 2 2V20a2 2 0 0 1 -2 2H7a2 2 0 0 1 -2 -2V4a2 2 0 0 1 2 -2Z",
                "M12 18L12.01 18",
            ]
        case .strikethrough: ["M16 4H9a3 3 0 0 0-2.83 4", "M14 12a4 4 0 0 1 0 8H6", "M4 12L20 12"]
        case .listOrdered: ["M10 12h11", "M10 18h11", "M10 6h11", "M4 10h2", "M4 6h1v4", "M6 18H4c0-1 2-2 2-3s-1-1.5-2-1"]
        case .textQuote: ["M17 6H3", "M21 12H8", "M21 18H8", "M3 12v6"]
        case .indent: ["M3 8L7 12L3 16", "M21 12L11 12", "M21 6L11 6", "M21 18L11 18"]
        case .outdent: ["M7 8L3 12L7 16", "M21 12L11 12", "M21 6L11 6", "M21 18L11 18"]
        case .sidebar: ["M5 3H19a2 2 0 0 1 2 2V19a2 2 0 0 1 -2 2H5a2 2 0 0 1 -2 -2V5a2 2 0 0 1 2 -2Z", "M15 3L15 21"]
        case .sidebarOpen:
            [
                "M5 3H19a2 2 0 0 1 2 2V19a2 2 0 0 1 -2 2H5a2 2 0 0 1 -2 -2V5a2 2 0 0 1 2 -2Z",
                "M15 3L15 21",
                "M17 4L17 20",
                "M19 4L19 20",
            ]
        case .chevronsDownUp: ["M7 20L12 15L17 20", "M7 4L12 9L17 4"]
        case .chevronsUpDown: ["M7 15L12 20L17 15", "M7 9L12 4L17 9"]
        case .palette:
            [
                "M13 6.5a0.5 0.5 0 1 0 1 0a0.5 0.5 0 1 0 -1 0Z",
                "M17 10.5a0.5 0.5 0 1 0 1 0a0.5 0.5 0 1 0 -1 0Z",
                "M8 7.5a0.5 0.5 0 1 0 1 0a0.5 0.5 0 1 0 -1 0Z",
                "M6 12.5a0.5 0.5 0 1 0 1 0a0.5 0.5 0 1 0 -1 0Z",
                "M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.926 0 1.648-.746 1.648-1.688 0-.437-.18-.835-.437-1.125-.29-.289-.438-.652-.438-1.125a1.64 1.64 0 0 1 1.668-1.668h1.996c3.051 0 5.555-2.503 5.555-5.554C21.965 6.012 17.461 2 11.995 2z",
            ]
        }
    }
}
