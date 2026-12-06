package com.todopia.feature.editor

import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.SemanticsNodeInteractionCollection
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.junit4.v2.AndroidComposeTestRule
import androidx.compose.ui.test.onAllNodesWithContentDescription

fun SemanticsNodeInteraction.assertDoesNotExistCompat(): SemanticsNodeInteraction = also { assertDoesNotExist() }

fun SemanticsNodeInteraction.assertExistsCompat(): SemanticsNodeInteraction = also { assertExists() }

/** Every checklist item box of the rendered description, in order. */
fun androidx.compose.ui.test.junit4.ComposeTestRule.onAllChecklist(): SemanticsNodeInteractionCollection =
    onAllNodes(hasContentDescription("Checklist item"))
