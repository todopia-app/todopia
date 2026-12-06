// The editor's long-lived actions forward every member to the host's current ones: a member left out runs the
// interface's empty default instead (the footer's calendar button did nothing on the phone this way, 2026-11-25).
package com.todopia.feature.editor

import java.lang.reflect.Method
import java.lang.reflect.Modifier
import java.lang.reflect.Proxy
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

class LatestEditorActionsTest {
    /** Every member of [EditorActions] (its own and its defaults), as the JVM sees them. */
    private val members: List<Method> =
        EditorActions::class.java.methods.filter { !Modifier.isStatic(it.modifiers) }

    /** A host that records the name of every member called on it. */
    private fun recorder(calls: MutableList<String>): EditorActions =
        Proxy.newProxyInstance(EditorActions::class.java.classLoader, arrayOf(EditorActions::class.java)) { _, m, _ ->
            calls.add(m.name)
            if (m.returnType == java.lang.Boolean.TYPE) false else null
        } as EditorActions

    private fun argument(type: Class<*>): Any? = when (type) {
        String::class.java -> "x"
        List::class.java -> emptyList<String>()
        java.lang.Boolean.TYPE -> false
        else -> "x"
    }

    @Test
    fun everyMemberReachesTheHostsCurrentActions() {
        assertTrue(members.any { it.name == "showInCalendar" })
        for (m in members) {
            val calls = ArrayList<String>()
            val host = recorder(calls)
            val actions = LatestEditorActions { host }
            m.invoke(actions, *m.parameterTypes.map(::argument).toTypedArray())
            assertEquals(listOf(m.name), calls, "${m.name} is not forwarded")
        }
    }

    @Test
    fun aCallGoesToTheActionsOfTheMomentNotTheFirstOnes() {
        val first = ArrayList<String>()
        val second = ArrayList<String>()
        var host = recorder(first)
        val actions = LatestEditorActions { host }
        host = recorder(second)
        actions.showInCalendar("t", "2027-01-06")
        assertEquals(emptyList(), first)
        assertEquals(listOf("showInCalendar"), second)
    }
}
