// swift-tools-version: 6.2
// TodopiaUI: the iOS modules of the client (ADR 0047) — UIKit / SwiftUI / WidgetKit. Built and tested for the iOS
// Simulator with xcodebuild (scripts/ios-check.sh). Layers (apps/ios/AGENTS.md), continuing TodopiaKit's:
//   2 TPDesign · TPPlatform   5 TPComponents
//   6 TPCalendar · TPTasks · TPEditor · TPSearchUI · TPAccount · TPCapture · TPReminders · TPWidgets · TPWidgetsUI
//   7 TPAppShell
// Features never depend on each other; they meet in TPAppShell. scripts/ios-layering.py checks this file.
// Every target keeps its AGENTS.md beside its sources (excluded from the build).
import PackageDescription

/// UI code runs on the main actor unless it says otherwise (Swift 6.2 default isolation).
let ui: [SwiftSetting] = [
    .swiftLanguageMode(.v6),
    .enableUpcomingFeature("ExistentialAny"),
    .defaultIsolation(MainActor.self),
    .treatAllWarnings(as: .error),
]

let kit: [Target.Dependency] = [
    .product(name: "TPCore", package: "TodopiaKit"),
    .product(name: "TPProto", package: "TodopiaKit"),
    .product(name: "TPShared", package: "TodopiaKit"),
    .product(name: "TPSync", package: "TodopiaKit"),
    .product(name: "TPAuth", package: "TodopiaKit"),
    .product(name: "TPModel", package: "TodopiaKit"),
    .product(name: "TPCommands", package: "TodopiaKit"),
]

func feature(_ name: String, extra: [Target.Dependency] = []) -> Target {
    .target(
        name: name,
        dependencies: kit + ["TPDesign", "TPPlatform", "TPComponents"] + extra,
        exclude: ["AGENTS.md"],
        swiftSettings: ui
    )
}

let package = Package(
    name: "TodopiaUI",
    platforms: [.iOS(.v17)],
    products: [
        .library(name: "TPAppShell", targets: ["TPAppShell"]),
        .library(name: "TPWidgetsUI", targets: ["TPWidgetsUI"]),
        .library(name: "TPDesign", targets: ["TPDesign"]),
    ],
    dependencies: [
        .package(path: "../TodopiaKit"),
    ],
    targets: [
        // 2
        // The themes' fonts: the web's own woff2 files, latin and cyrillic, and their licences (ADR 0048).
        .target(name: "TPDesign", exclude: ["AGENTS.md"], resources: [.copy("Fonts")], swiftSettings: ui),
        .target(
            name: "TPPlatform",
            dependencies: [
                .product(name: "TPCore", package: "TodopiaKit"),
                .product(name: "TPShared", package: "TodopiaKit"),
                .product(name: "TPSync", package: "TodopiaKit"),
                .product(name: "TPAuth", package: "TodopiaKit"),
            ],
            exclude: ["AGENTS.md"],
            swiftSettings: ui
        ),
        // 5
        .target(
            name: "TPComponents",
            dependencies: kit + ["TPDesign", "TPPlatform"],
            exclude: ["AGENTS.md"],
            // Christmas's sleigh bells (the web's `web/src/lib/ui/sounds/`), played by `CompletionSound`.
            resources: [.process("Sound/Clips")],
            swiftSettings: ui
        ),
        // 6
        feature("TPCalendar"),
        feature("TPTasks"),
        feature("TPEditor"),
        feature("TPSearchUI"),
        feature("TPAccount"),
        feature("TPCapture"),
        feature("TPReminders"),
        feature("TPWidgets"),
        .target(
            name: "TPWidgetsUI",
            dependencies: [
                .product(name: "TPCore", package: "TodopiaKit"),
                .product(name: "TPShared", package: "TodopiaKit"),
                "TPDesign",
            ],
            exclude: ["AGENTS.md"],
            swiftSettings: ui
        ),
        // 7
        .target(
            name: "TPAppShell",
            dependencies: kit + [
                "TPDesign", "TPPlatform", "TPComponents", "TPCalendar", "TPTasks", "TPEditor", "TPSearchUI",
                "TPAccount", "TPCapture", "TPReminders", "TPWidgets", "TPWidgetsUI",
            ],
            exclude: ["AGENTS.md"],
            swiftSettings: ui
        ),

        .testTarget(name: "TPDesignTests", dependencies: ["TPDesign"], swiftSettings: ui),
        .testTarget(name: "TPPlatformTests", dependencies: ["TPPlatform"], swiftSettings: ui),
        .testTarget(name: "TPComponentsTests", dependencies: ["TPComponents", "TPDesign"] + kit, swiftSettings: ui),
        .testTarget(name: "TPCalendarTests", dependencies: ["TPCalendar"] + kit, swiftSettings: ui),
        .testTarget(name: "TPTasksTests", dependencies: ["TPTasks"] + kit, swiftSettings: ui),
        .testTarget(name: "TPEditorTests", dependencies: ["TPEditor"] + kit, swiftSettings: ui),
        .testTarget(name: "TPSearchUITests", dependencies: ["TPSearchUI", "TPComponents"] + kit, swiftSettings: ui),
        .testTarget(name: "TPAccountTests", dependencies: ["TPAccount"] + kit, swiftSettings: ui),
        .testTarget(name: "TPCaptureTests", dependencies: ["TPCapture"] + kit, swiftSettings: ui),
        .testTarget(name: "TPRemindersTests", dependencies: ["TPReminders"] + kit, swiftSettings: ui),
        .testTarget(name: "TPWidgetsTests", dependencies: ["TPWidgets", "TPWidgetsUI"] + kit, swiftSettings: ui),
        .testTarget(
            name: "TPAppShellTests",
            dependencies: ["TPAppShell", "TPEditor", "TPWidgets", "TPComponents"] + kit,
            swiftSettings: ui
        ),
    ]
)
