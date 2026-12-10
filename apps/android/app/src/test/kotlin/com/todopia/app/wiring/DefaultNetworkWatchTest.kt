package com.todopia.app.wiring

import kotlin.test.Test
import kotlin.test.assertEquals

/**
 * The default network callback as the transport needs it. A blocked app (Android 16's background firewall chain, seen
 * on a Xiaomi on 2026-12-10: its sockets destroyed 5 s after it left the screen) is offline, and the unblock is
 * connectivity regained, so the link comes back at once instead of after a backoff grown in the background.
 */
class DefaultNetworkWatchTest {
    private val events = mutableListOf<String>()
    private val watch = DefaultNetworkWatch<String>(
        connectivity = { events += if (it) "online" else "offline" },
        networkChanged = { events += "changed" }
    )

    @Test
    fun aBlockedAppIsOfflineAndTheUnblockIsConnectivityRegained() {
        watch.available("wifi")
        watch.blockedStatusChanged("wifi", false)
        watch.blockedStatusChanged("wifi", true)
        watch.blockedStatusChanged("wifi", false)
        assertEquals(listOf("online", "offline", "online"), events)
    }

    @Test
    fun aNetworkThatArrivesWhileBlockedIsNotUsable() {
        watch.available("wifi")
        watch.blockedStatusChanged("wifi", true)
        events.clear()
        watch.available("cell")
        assertEquals(listOf("offline"), events)
        watch.blockedStatusChanged("cell", false)
        assertEquals(listOf("offline", "online"), events)
    }

    @Test
    fun aNewDefaultNetworkWhileUsableRestartsTheLink() {
        watch.available("wifi")
        watch.available("cell")
        assertEquals(listOf("online", "online", "changed"), events)
    }

    @Test
    fun theReportOfANetworkThatIsNotTheDefaultIsIgnored() {
        watch.available("wifi")
        watch.blockedStatusChanged("vpn", true)
        assertEquals(listOf("online"), events)
    }

    @Test
    fun aLostNetworkIsOffline() {
        watch.available("wifi")
        watch.lost("wifi")
        watch.available("wifi")
        assertEquals(listOf("online", "offline", "online"), events)
    }
}
