// swift-tools-version: 6.0
// Pinned build tools for apps/ios (protoc-gen-swift), as server/tools.mod pins buf.
// `make gen-ios` builds the plugin from here; the runtime library in TodopiaKit pins the same version.
import PackageDescription

let package = Package(
    name: "TodopiaTools",
    platforms: [.macOS(.v14)],
    dependencies: [
        .package(url: "https://github.com/apple/swift-protobuf.git", exact: "1.41.0"),
    ],
    targets: [
        .target(name: "TodopiaToolsPlaceholder", path: "Placeholder"),
    ]
)
