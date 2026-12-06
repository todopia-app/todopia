package com.todopia.feature.account

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue
import org.junit.Before
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class PrefsAccountStoresTest {
    private val context: Context = ApplicationProvider.getApplicationContext()
    private lateinit var stores: PrefsAccountStores

    @Before
    fun setUp() {
        context.getSharedPreferences("account_flow", Context.MODE_PRIVATE).edit().clear().commit()
        stores = PrefsAccountStores(context)
    }

    @Test
    fun pendingSignOutsAreKeptUntilRemovedAndSurviveANewInstance() {
        val a = PendingSignOut(SignOutKind.This, "tok-a_1")
        val b = PendingSignOut(SignOutKind.All, "tok-b-2")
        stores.signOut.add(a)
        stores.signOut.add(b)
        stores.signOut.add(a)
        assertEquals(setOf(a, b), PrefsAccountStores(context).signOut.all().toSet())
        stores.signOut.remove(a)
        assertEquals(listOf(b), PrefsAccountStores(context).signOut.all())
        stores.signOut.remove(b)
        assertTrue(stores.signOut.all().isEmpty())
    }

    @Test
    fun theOAuthFlowIsTakenOnce() {
        stores.oauth.save(PendingOAuth("verifier", 42L))
        assertEquals(PendingOAuth("verifier", 42L), PrefsAccountStores(context).oauth.take())
        assertNull(stores.oauth.take())
    }

    @Test
    fun clearingForgetsTheOAuthFlow() {
        stores.oauth.save(PendingOAuth("verifier", 42L))
        stores.oauth.clear()
        assertNull(stores.oauth.take())
    }

    @Test
    fun theOwnerIsKeptUntilCleared() {
        assertNull(stores.owner.get())
        stores.owner.set("u1")
        assertEquals("u1", PrefsAccountStores(context).owner.get())
        stores.owner.clear()
        assertNull(stores.owner.get())
    }

    @Test
    fun secretsStayOutOfToString() {
        assertFalse("s3cr3t" in PendingSignOut(SignOutKind.This, "s3cr3t").toString())
        assertFalse("s3cr3t" in PendingOAuth("s3cr3t", 1L).toString())
    }
}
