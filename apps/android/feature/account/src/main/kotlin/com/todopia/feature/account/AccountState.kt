package com.todopia.feature.account

import com.todopia.auth.StoredAccount

/**
 * Who is signed in on this device (the web's `AccountStatus` of web/src/lib/model/account.svelte.ts, plus
 * [SessionLost]).
 */
sealed interface AccountState {
    /** Before the stored account was read. Nothing is shown. */
    data object Loading : AccountState

    data object SignedOut : AccountState

    /** The account is known from the device and shown at once; the server confirms it in the background. */
    data class SignedIn(val account: StoredAccount) : AccountState

    /**
     * The server rejected the token (the sync engine's 401 / 4401, or a `me()` answering 401): the session is gone, the
     * local data is kept and the sign-in screen asks for a new session. Signing in as the same user resumes (the
     * unsynced changes are still in the outbox); as another user, the local data is deleted first.
     */
    data class SessionLost(val account: StoredAccount) : AccountState
}

/** A one-off message for the sign-in screen (a failed OAuth redirect); the wording is [com.todopia.auth.AuthMessages]'. */
sealed interface AccountEvent {
    data class Notice(val message: String) : AccountEvent
}
