package com.todopia.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.State
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.referentialEqualityPolicy
import androidx.compose.runtime.remember

/**
 * `rememberUpdatedState` by identity: the latest [value] of every composition. `rememberUpdatedState` keeps a value
 * that `equals` the new one, and a reference to a local function (`::update`) equals every other reference to it,
 * whatever it captured: a long-lived callback (a gesture, an effect) kept with it reads the first composition's values
 * for as long as it lives (the Tasks screen's drag lifted the wrong row after the rows changed, 2026-11-23). Use this
 * for any callback a `pointerInput` or an effect keeps.
 */
@Composable
fun <T> rememberLatest(value: T): State<T> =
    remember { mutableStateOf(value, referentialEqualityPolicy()) }.apply { this.value = value }
