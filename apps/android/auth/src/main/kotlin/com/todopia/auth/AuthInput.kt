package com.todopia.auth

/**
 * Client-side input rules, applied before a request is sent. The web validates through its form fields
 * (`type=email`, `minlength=10`, web/src/lib/features/auth, `normalizeCode` of web/src/lib/widgets/code.ts); the server
 * stays the authority (`weak_password`, `invalid_email`, `invalid_code` answer what these let through).
 */
object AuthInput {
    const val PASSWORD_MIN = 10
    const val PASSWORD_MAX = 128
    const val CODE_LENGTH = 6
    private const val EMAIL_MAX = 254 // RFC 5321's path limit, the server's `maxEmailLen`

    // The WHATWG "valid email address" of `<input type=email>`, which the web's fields use.
    private val EMAIL = Regex(
        "^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?" +
            "(?:\\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$"
    )

    /** What to send: trimmed (the server trims and lowercases). */
    fun normalizeEmail(raw: String): String = raw.trim()

    fun isValidEmail(raw: String): Boolean {
        val email = normalizeEmail(raw)
        return email.length <= EMAIL_MAX && EMAIL.matches(email)
    }

    /** 10 to 128 characters, counted in code points like the server (`password.Check` counts runes). */
    fun isValidPassword(password: String): Boolean =
        password.codePointCount(0, password.length) in PASSWORD_MIN..PASSWORD_MAX

    /** A typed or pasted code as the digits it holds, at most six (`123 456` becomes `123456`). */
    fun normalizeCode(raw: String): String = raw.filter { it in '0'..'9' }.take(CODE_LENGTH)

    fun isCompleteCode(code: String): Boolean = code.length == CODE_LENGTH && code.all { it in '0'..'9' }
}
