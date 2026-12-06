import Foundation

/// The repository's files the Kotlin and web sources live in, found from this file's path (the shared sources bind
/// every implementation; a test reads them from the repository, never a copy).
enum RepoRoot {
    static let url: URL = {
        var dir = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
        while dir.path != "/" {
            if FileManager.default.fileExists(atPath: dir.appendingPathComponent("apps/android").path) { return dir }
            dir.deleteLastPathComponent()
        }
        preconditionFailure("the repository root was not found above \(#filePath)")
    }()

    /// The text of a repository file.
    static func read(_ path: String) throws -> String {
        try String(contentsOf: url.appendingPathComponent(path), encoding: .utf8)
    }

    static let kotlinTheme = "apps/android/ui/src/main/kotlin/com/todopia/ui/theme"
}
