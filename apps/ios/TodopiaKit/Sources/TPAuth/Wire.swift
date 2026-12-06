// Swift-only: the request and response helpers that apps/android/auth/src/main/kotlin/com/todopia/auth/AuthApi.kt and
// PhotosApi.kt each repeat (the header-safe token, `Retry-After`, the `{"error":"<code>"}` reader, a JSON object of
// strings, the native headers), shared by `AuthAPI` and `PhotosAPI`.
import Foundation

enum Wire {
    static let jsonContentType = "application/json; charset=utf-8"

    /// A token is base64url; anything else cannot be a session (and must not reach a header).
    static func isHeaderSafe(_ token: String) -> Bool {
        !token.isEmpty && token.unicodeScalars.allSatisfy { c in
            ("A"..."Z").contains(c) || ("a"..."z").contains(c) || ("0"..."9").contains(c) || c == "-" || c == "_"
        }
    }

    /// The whole seconds of a `Retry-After` header; nil when it is missing, empty, an HTTP date or out of range.
    static func retryAfter(_ response: HTTPURLResponse) -> Int? {
        guard let raw = response.value(forHTTPHeaderField: "Retry-After")?.trimmingCharacters(in: .whitespaces),
              !raw.isEmpty, raw.unicodeScalars.allSatisfy({ ("0"..."9").contains($0) })
        else { return nil }
        return Int(raw)
    }

    /// The `error` string of `{"error":"<code>"}`, or nil when the body is anything else.
    static func errorCode(_ body: Data) -> String? {
        guard let object = try? JSONSerialization.jsonObject(with: body) as? [String: Any] else { return nil }
        return object["error"] as? String
    }

    /// A JSON object of string fields in the given order (the server refuses unknown fields; the order keeps bodies
    /// stable for tests and logs). Slashes are not escaped.
    static func object(_ fields: KeyValuePairs<String, String>) -> Data {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.withoutEscapingSlashes]
        var out = Data("{".utf8)
        for (index, (key, value)) in fields.enumerated() {
            if index > 0 { out.append(contentsOf: Array(",".utf8)) }
            // Encoding a String cannot fail.
            out.append(try! encoder.encode(key))
            out.append(contentsOf: Array(":".utf8))
            out.append(try! encoder.encode(value))
        }
        out.append(contentsOf: Array("}".utf8))
        return out
    }

    /// A request with the native client's headers: `X-TP-Client: native` (the server then answers a token instead of
    /// a cookie and skips the Origin check), `Accept: application/json`, the bearer when given. Never an `Origin`,
    /// never a cookie.
    static func request(_ url: URL, method: String, bearer: String?, body: Data? = nil) -> URLRequest {
        var request = URLRequest(url: url)
        request.httpMethod = method
        request.httpShouldHandleCookies = false
        request.cachePolicy = .reloadIgnoringLocalCacheData
        request.setValue("native", forHTTPHeaderField: "X-TP-Client")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        if let bearer { request.setValue("Bearer \(bearer)", forHTTPHeaderField: "Authorization") }
        if let body {
            request.setValue(jsonContentType, forHTTPHeaderField: "Content-Type")
            request.httpBody = body
        } else if method == "POST" {
            request.httpBody = Data() // Content-Length: 0, as OkHttp's empty body
        }
        return request
    }

    /// `base` without trailing slashes: `https://todopia.app/` and `https://todopia.app` are one base.
    static func base(_ url: URL) -> String {
        var base = url.absoluteString.trimmingCharacters(in: .whitespaces)
        while base.hasSuffix("/") { base.removeLast() }
        return base
    }

    /// Percent-encodes everything but RFC 3986's unreserved characters (so `+`, `&`, `=` and spaces survive a query,
    /// as OkHttp's `addQueryParameter` and `addPathSegment` do).
    static func escape(_ s: String) -> String {
        var allowed = CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789")
        allowed.insert(charactersIn: "-._~")
        // A String always percent-encodes (only invalid UTF-16 makes it fail, which Swift strings cannot hold).
        return s.addingPercentEncoding(withAllowedCharacters: allowed) ?? ""
    }
}

extension KeyedDecodingContainer {
    /// The value at `key`, or `value` when the key is absent. A present `null` is still an error, as kotlinx's
    /// default `Json` (no input coercion) treats it.
    func decode<T: Decodable>(_ type: T.Type, forKey key: Key, default value: T) throws -> T {
        contains(key) ? try decode(type, forKey: key) : value
    }
}
