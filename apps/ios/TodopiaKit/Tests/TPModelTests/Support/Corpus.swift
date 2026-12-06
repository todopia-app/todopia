// Port of the corpus half of apps/android/model/src/test/kotlin/com/todopia/model/Fixtures.kt: a shared corpus of the
// repository (`proto/testdata/<path>`), read where it lives (never a copy). The repository root is found by walking up
// from this file to the directory that holds `proto/testdata`.
import Foundation

enum RepoRoot {
    static let url: URL = {
        var dir = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
        while dir.path != "/" {
            if FileManager.default.fileExists(atPath: dir.appendingPathComponent("proto/testdata").path) { return dir }
            dir = dir.deletingLastPathComponent()
        }
        preconditionFailure("no proto/testdata above \(#filePath)")
    }()
}

/// The decoded JSON of `proto/testdata/<path>`.
func corpus(_ path: String) throws -> Any {
    let data = try Data(contentsOf: RepoRoot.url.appendingPathComponent("proto/testdata/\(path)"))
    return try JSONSerialization.jsonObject(with: data)
}

struct CorpusError: Error, CustomStringConvertible {
    let description: String
}

/// A JSON object of a corpus with typed reads that fail the test with the key's name.
struct JSONObject {
    let raw: [String: Any]

    init(_ any: Any) throws {
        guard let raw = any as? [String: Any] else { throw CorpusError(description: "not an object: \(any)") }
        self.raw = raw
    }

    func str(_ key: String) throws -> String {
        guard let s = raw[key] as? String else { throw CorpusError(description: "no string \(key)") }
        return s
    }

    func strOrNil(_ key: String) -> String? { raw[key] as? String }

    func strings(_ key: String) throws -> [String] {
        guard let a = raw[key] as? [String] else { throw CorpusError(description: "no strings \(key)") }
        return a
    }

    func array(_ key: String) throws -> [Any] {
        guard let a = raw[key] as? [Any] else { throw CorpusError(description: "no array \(key)") }
        return a
    }

    func objects(_ key: String) throws -> [JSONObject] { try array(key).map(JSONObject.init) }
}
