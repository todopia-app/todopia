package com.todopia.core

import java.time.Instant

/** The wall clock, injected everywhere a pure module needs "now" (apps/android/AGENTS.md invariant 4). */
fun interface Clock {
    fun now(): Instant

    companion object {
        /** The system clock; only `:app` wiring and tests that need real time use it. */
        val System: Clock = Clock { Instant.now() }
    }
}
