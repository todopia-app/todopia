// swift-tools-version: 6.2
// TodopiaKit: the pure Swift modules of the iOS client (ADR 0047). Foundation only — no UIKit, no SwiftUI — so every
// target builds and tests on the Mac host with `swift test` in seconds. Layers (apps/ios/AGENTS.md):
//   1 TPCore · TPProto · TPShared   2 TPSync · TPAuth   3 TPModel   4 TPCommands
// A target depends only on targets of lower layers; scripts/ios-layering.py checks this file against the table.
// Every target keeps its AGENTS.md beside its sources (excluded from the build).
import PackageDescription

let swift6: [SwiftSetting] = [
    .swiftLanguageMode(.v6),
    .enableUpcomingFeature("ExistentialAny"),
    .treatAllWarnings(as: .error),
]
// Generated code (TPProto/Generated) is built in plain Swift 6 mode.
let generated: [SwiftSetting] = [.swiftLanguageMode(.v6)]

let package = Package(
    name: "TodopiaKit",
    platforms: [.iOS(.v17), .macOS(.v14)],
    products: [
        .library(name: "TPCore", targets: ["TPCore"]),
        .library(name: "TPProto", targets: ["TPProto"]),
        .library(name: "TPShared", targets: ["TPShared"]),
        .library(name: "TPSync", targets: ["TPSync"]),
        .library(name: "TPAuth", targets: ["TPAuth"]),
        .library(name: "TPModel", targets: ["TPModel"]),
        .library(name: "TPCommands", targets: ["TPCommands"]),
    ],
    dependencies: [
        // The same version as apps/ios/Tools (protoc-gen-swift); bump both together.
        .package(url: "https://github.com/apple/swift-protobuf.git", exact: "1.41.0"),
    ],
    targets: [
        // 1
        .target(name: "TPCore", exclude: ["AGENTS.md"], swiftSettings: swift6),
        .target(
            name: "TPProto",
            dependencies: [.product(name: "SwiftProtobuf", package: "swift-protobuf")],
            exclude: ["AGENTS.md"],
            swiftSettings: generated
        ),
        .target(name: "TPShared", exclude: ["AGENTS.md"], swiftSettings: swift6),
        // 2
        .target(name: "TPSync", dependencies: ["TPCore", "TPProto"], exclude: ["AGENTS.md"], swiftSettings: swift6),
        .target(name: "TPAuth", dependencies: ["TPCore"], exclude: ["AGENTS.md"], swiftSettings: swift6),
        // 3
        .target(name: "TPModel", dependencies: ["TPCore", "TPProto", "TPSync"], exclude: ["AGENTS.md"], swiftSettings: swift6),
        // 4
        .target(name: "TPCommands", dependencies: ["TPCore", "TPProto", "TPSync", "TPModel"], exclude: ["AGENTS.md"], swiftSettings: swift6),

        .testTarget(name: "TPCoreTests", dependencies: ["TPCore"], swiftSettings: swift6),
        .testTarget(name: "TPProtoTests", dependencies: ["TPProto"], swiftSettings: swift6),
        .testTarget(name: "TPSharedTests", dependencies: ["TPShared"], swiftSettings: swift6),
        .testTarget(name: "TPSyncTests", dependencies: ["TPSync", "TPCore", "TPProto"], swiftSettings: swift6),
        .testTarget(name: "TPAuthTests", dependencies: ["TPAuth"], swiftSettings: swift6),
        .testTarget(
            name: "TPModelTests",
            dependencies: ["TPModel", "TPCore", "TPProto", "TPSync"],
            swiftSettings: swift6
        ),
        .testTarget(
            name: "TPCommandsTests",
            dependencies: ["TPCommands", "TPModel", "TPCore", "TPProto", "TPSync"],
            swiftSettings: swift6
        ),
    ]
)
