// Port of apps/android/auth/src/main/kotlin/com/todopia/auth/AuthResult.kt
/// The outcome of an auth call: the value or a typed failure. Mirrors `Result<T>` of web/src/lib/auth/client.ts; in
/// Swift it is the standard `Result` (its `map`, `get()` and `switch` included). `AuthAPI` never throws for an HTTP or a
/// network error; it returns `.failure`.
public typealias AuthResult<T> = Result<T, AuthError>

extension Result where Failure == AuthError {
    /// The value of a success, nil for a failure (Kotlin's `getOrNull`).
    public var value: Success? {
        if case .success(let value) = self { value } else { nil }
    }

    /// The error of a failure, nil for a success (Kotlin's `errorOrNull`).
    public var error: AuthError? {
        if case .failure(let error) = self { error } else { nil }
    }
}
