// Where the app keeps its files: the database, the error journal.
public import Foundation

/// The app's private directories. Everything here is excluded from iCloud backup (the server is the authority, and the
/// bearer token must never travel) and protected `completeUntilFirstUserAuthentication`, so background refresh and
/// notification actions can read the database after the first unlock.
public nonisolated enum Storage {
    /// `Application Support/todopia/<name>`, created on first use with the protection and backup attributes.
    public static func directory(_ name: String, fileManager: FileManager = .default) throws -> URL {
        let base = try fileManager.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil,
                                       create: true)
        var url = base.appendingPathComponent("todopia", isDirectory: true).appendingPathComponent(name, isDirectory: true)
        try prepare(&url, fileManager: fileManager)
        return url
    }

    /// Creates `url` if needed and sets its protection class and backup exclusion.
    public static func prepare(_ url: inout URL, fileManager: FileManager = .default) throws {
        try fileManager.createDirectory(at: url, withIntermediateDirectories: true, attributes: [
            .protectionKey: FileProtectionType.completeUntilFirstUserAuthentication,
        ])
        try fileManager.setAttributes([.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication],
                                      ofItemAtPath: url.path)
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try url.setResourceValues(values)
    }
}
