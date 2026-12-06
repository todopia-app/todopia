package com.todopia.feature.account

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp

/** The provider's display name (`providerName` of web/src/lib/commands). */
internal fun providerName(provider: String): String = when (provider) {
    "google" -> "Google"
    "github" -> "GitHub"
    "linkedin" -> "LinkedIn"
    else -> provider.replaceFirstChar { it.uppercase() }
}

/**
 * "or", then one button per sign-in provider the server has enabled (port of
 * web/src/lib/features/auth/ProviderButtons.svelte). Nothing when there are none: email sign-in still works.
 */
@Composable
internal fun ProviderButtons(providers: List<String>, onProvider: (String) -> Unit, modifier: Modifier = Modifier) {
    if (providers.isEmpty()) return
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Hint(stringResource(R.string.account_or), Modifier.fillMaxWidth(), textAlign = TextAlign.Center)
        for (provider in providers) {
            AccountButton(
                text = stringResource(R.string.account_continue_with, providerName(provider)),
                onClick = { onProvider(provider) },
                kind = ButtonKind.Secondary
            )
        }
    }
}
