// The small SQLite3 wrapper SqlitePersistence.swift needs (apps/android uses androidx.sqlite's SQLiteConnection and
// SQLiteStatement for the same: open, exec, prepare, bind, step, read columns). No wrapper library (apps/ios/AGENTS.md):
// prepared statements, blobs bound with SQLITE_TRANSIENT (SQLite copies them), every statement finalized, every error
// thrown with SQLite's own message. Not thread-safe: one connection is confined to the persistence's writer queue.
import Foundation
import SQLite3

/// A failed SQLite call: the (extended) result code and `sqlite3_errmsg` at the time.
struct SQLiteError: Error, CustomStringConvertible, Equatable {
    let code: Int32
    let message: String

    /// The primary result code (`SQLITE_CORRUPT` for `SQLITE_CORRUPT_INDEX`, …).
    var primaryCode: Int32 { code & 0xff }

    var description: String { "SQLite error \(code): \(message)" }
}

/// SQLite copies a bound blob or text before `bind` returns.
private let transient = unsafeBitCast(-1, to: sqlite3_destructor_type.self)

final class SQLiteConnection {
    private var db: OpaquePointer?

    init(path: String) throws {
        var handle: OpaquePointer?
        let flags = SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE | SQLITE_OPEN_NOMUTEX
        let rc = sqlite3_open_v2(path, &handle, flags, nil)
        guard rc == SQLITE_OK, let handle else {
            let message = handle.map { String(cString: sqlite3_errmsg($0)) } ?? "cannot open \(path)"
            sqlite3_close_v2(handle)
            throw SQLiteError(code: rc, message: message)
        }
        sqlite3_extended_result_codes(handle, 1) // the precise code in every error (`SQLITE_IOERR_WRITE`, …)
        db = handle
    }

    deinit { close() }

    var isOpen: Bool { db != nil }

    func close() {
        guard let d = db else { return }
        db = nil
        sqlite3_close_v2(d) // closes once the last statement is finalized; ours always are
    }

    private func handle() throws -> OpaquePointer {
        guard let d = db else { throw SQLiteError(code: SQLITE_MISUSE, message: "connection closed") }
        return d
    }

    /// Runs one or more statements without results.
    func exec(_ sql: String) throws {
        let d = try handle()
        var err: UnsafeMutablePointer<CChar>?
        let rc = sqlite3_exec(d, sql, nil, nil, &err)
        if rc != SQLITE_OK {
            let message = err.map { String(cString: $0) } ?? String(cString: sqlite3_errmsg(d))
            sqlite3_free(err)
            throw SQLiteError(code: rc, message: message)
        }
    }

    func prepare(_ sql: String) throws -> SQLiteStatement {
        let d = try handle()
        var st: OpaquePointer?
        let rc = sqlite3_prepare_v2(d, sql, -1, &st, nil)
        guard rc == SQLITE_OK, let st else {
            sqlite3_finalize(st)
            throw SQLiteError(code: rc, message: String(cString: sqlite3_errmsg(d)))
        }
        return SQLiteStatement(st, db: d)
    }

    /// True inside an open transaction.
    var inTransaction: Bool {
        guard let d = db else { return false }
        return sqlite3_get_autocommit(d) == 0
    }

    /// The single integer a pragma (or a query) answers; nil when it answers no row.
    func scalarInt(_ sql: String) throws -> Int64? {
        let st = try prepare(sql)
        defer { st.finalize() }
        return try st.step() ? st.int64(0) : nil
    }

    /// The single text a pragma (or a query) answers; nil when it answers no row.
    func scalarText(_ sql: String) throws -> String? {
        let st = try prepare(sql)
        defer { st.finalize() }
        return try st.step() ? st.text(0) : nil
    }
}

final class SQLiteStatement {
    private var st: OpaquePointer?
    private let db: OpaquePointer

    fileprivate init(_ st: OpaquePointer, db: OpaquePointer) {
        self.st = st
        self.db = db
    }

    deinit { finalize() }

    func finalize() {
        guard let s = st else { return }
        st = nil
        sqlite3_finalize(s)
    }

    private func handle() throws -> OpaquePointer {
        guard let s = st else { throw SQLiteError(code: SQLITE_MISUSE, message: "statement finalized") }
        return s
    }

    private func check(_ rc: Int32) throws {
        if rc != SQLITE_OK { throw SQLiteError(code: rc, message: String(cString: sqlite3_errmsg(db))) }
    }

    func bind(_ index: Int32, _ value: Int64) throws { try check(sqlite3_bind_int64(try handle(), index, value)) }

    func bind(_ index: Int32, _ value: String) throws {
        try check(sqlite3_bind_text(try handle(), index, value, -1, transient))
    }

    func bind(_ index: Int32, _ value: Data) throws {
        let s = try handle()
        let rc = value.withUnsafeBytes { buf -> Int32 in
            // A zero-length blob still binds a blob (not NULL): SQLite needs a non-null pointer for that.
            let p = buf.baseAddress ?? UnsafeRawPointer(bitPattern: 1)
            return sqlite3_bind_blob(s, index, p, Int32(buf.count), transient)
        }
        try check(rc)
    }

    /// Steps once: true when a row is available, false when done.
    func step() throws -> Bool {
        let rc = sqlite3_step(try handle())
        switch rc {
        case SQLITE_ROW: return true
        case SQLITE_DONE: return false
        default: throw SQLiteError(code: rc, message: String(cString: sqlite3_errmsg(db)))
        }
    }

    /// Steps a statement that returns no rows, then resets it and clears its bindings for the next use.
    func run() throws {
        let s = try handle()
        let rc = sqlite3_step(s)
        sqlite3_reset(s)
        sqlite3_clear_bindings(s)
        if rc != SQLITE_DONE, rc != SQLITE_ROW { throw SQLiteError(code: rc, message: String(cString: sqlite3_errmsg(db))) }
    }

    func int64(_ column: Int32) -> Int64 {
        guard let s = st else { return 0 }
        return sqlite3_column_int64(s, column)
    }

    func text(_ column: Int32) -> String {
        guard let s = st, let c = sqlite3_column_text(s, column) else { return "" }
        return String(cString: c)
    }

    func blob(_ column: Int32) -> Data {
        guard let s = st else { return Data() }
        let n = Int(sqlite3_column_bytes(s, column))
        guard n > 0, let p = sqlite3_column_blob(s, column) else { return Data() }
        return Data(bytes: p, count: n)
    }
}
