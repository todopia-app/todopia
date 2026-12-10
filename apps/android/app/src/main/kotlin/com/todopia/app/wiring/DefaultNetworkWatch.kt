package com.todopia.app.wiring

/**
 * The default network as the sync transport sees it, from `ConnectivityManager`'s default network callback (spec
 * §5.2: reconnect on connectivity regained). Usable means a default network this app is not blocked on: Android 15+
 * (the background firewall chain) and OEM freezers block a background app's network, report it through
 * `onBlockedStatusChanged`, and destroy its sockets ~5 s later. Reporting a block as offline keeps the transport from
 * piling up failed retries and a long backoff; the unblock (the app back on screen) is connectivity regained, which
 * reconnects at once. Generic over the network handle so it runs on the JVM; main thread.
 */
internal class DefaultNetworkWatch<N : Any>(
    /** Whether the app can use the network now (the engine's `onConnectivity`). */
    private val connectivity: (usable: Boolean) -> Unit,
    /** A new default network while usable (Wi-Fi to cellular without a loss): the engine's `onNetworkChanged`. */
    private val networkChanged: () -> Unit
) {
    private var network: N? = null
    private var blocked = false

    fun available(n: N) {
        val previous = network
        network = n
        connectivity(!blocked)
        if (!blocked && previous != null && previous != n) networkChanged()
    }

    fun lost(n: N) {
        if (network == n) network = null
        connectivity(false)
    }

    /** Blocks apply to the app (its uid), whichever network; only the default network's report is followed. */
    fun blockedStatusChanged(n: N, isBlocked: Boolean) {
        if (n != network || isBlocked == blocked) return
        blocked = isBlocked
        connectivity(!isBlocked)
    }
}
