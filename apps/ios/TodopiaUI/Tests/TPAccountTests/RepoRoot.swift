import Foundation

/// The repository's files the Kotlin and server sources live in, found from this file's path (a test reads shared
/// sources from the repository, never a copy).
enum RepoRoot {
    static let url: URL = {
        var dir = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
        while dir.path != "/" {
            if FileManager.default.fileExists(atPath: dir.appendingPathComponent("apps/android").path) { return dir }
            dir.deleteLastPathComponent()
        }
        preconditionFailure("the repository root was not found above \(#filePath)")
    }()

    static func read(_ path: String) throws -> String {
        try String(contentsOf: url.appendingPathComponent(path), encoding: .utf8)
    }
}
