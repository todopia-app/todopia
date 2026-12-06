package com.todopia.feature.calendar.data

import kotlin.test.Test
import kotlin.test.assertEquals

class TitleCaseTest {
    @Test
    fun everyWordStartsWithACapitalTheRestAsTyped() {
        assertEquals("Write The Q3 Report", titleCase("write the Q3 report"))
        assertEquals("  Call  Mum", titleCase("  call  mum"))
        assertEquals("Ünïcode Ärger", titleCase("ünïcode ärger"))
        assertEquals("1:1 With Sam", titleCase("1:1 with sam"))
    }
}
