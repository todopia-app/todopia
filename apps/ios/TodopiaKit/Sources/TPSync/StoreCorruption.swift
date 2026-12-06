// The classifier the app shell asks before it deletes a database that fails to open or load (no Android counterpart:
// Android's shell recreates its database only on SQLiteDatabaseCorruptException, which is this distinction).
import SQLite3

/// The stored schema is not one this build can read: a table or column its statements need is missing although the
/// file's `user_version` is this build's (a file written by something else, a half-applied schema).
struct StoreSchemaError: Error, CustomStringConvertible {
    let message: String

    var description: String { "the store's schema cannot be read: \(message)" }
}

/// True only when `error` says the database file itself is unusable — SQLite's `SQLITE_CORRUPT` or `SQLITE_NOTADB`
/// (any of their extended codes) or a schema this build cannot read — so deleting it and bootstrapping from the server
/// is the only way forward. False for everything that passes or is the device's state rather than the file's:
/// `SQLITE_FULL`, `SQLITE_IOERR`, `SQLITE_BUSY` / `SQLITE_LOCKED`, `SQLITE_CANTOPEN` (the file is protected until the
/// first unlock), `SQLITE_PERM` / `SQLITE_READONLY`, a closed persistence, a network error, a cancellation. The shell
/// deletes a database only when this is true: a false positive destroys the user's unsent edits.
public func isStoreCorruption(_ error: any Error) -> Bool {
    switch error {
    case let e as SQLiteError: e.primaryCode == SQLITE_CORRUPT || e.primaryCode == SQLITE_NOTADB
    case is StoreSchemaError: true
    default: false
    }
}
