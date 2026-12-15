package com.todopia.feature.account

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.todopia.ui.theme.Dope

/**
 * The public legal pages (`web/privacy`, `web/terms`), always on the production site whatever server a build talks to.
 * Google Play requires the privacy policy inside the app as well as on the listing; the sign-in, the sign-up and
 * Settings → About link both pages.
 */
internal object LegalPages {
    const val PRIVACY = "https://todopia.app/privacy"
    const val TERMS = "https://todopia.app/terms"

    /** Not a legal page: the public "AI assistants" page Settings → About links (spec 2026-12-13 §1.4). */
    const val AI = "https://todopia.app/ai"
}

/** The quiet "Privacy · Terms" line under the sign-in and sign-up forms; [onOpen] gets the page's URL. */
@Composable
internal fun LegalLinks(onOpen: (String) -> Unit, modifier: Modifier = Modifier) {
    val muted = Dope.colors.mutedForeground
    Row(
        modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(24.dp, Alignment.CenterHorizontally),
        verticalAlignment = Alignment.CenterVertically
    ) {
        TextLink(stringResource(R.string.account_privacy), onClick = { onOpen(LegalPages.PRIVACY) }, color = muted)
        TextLink(stringResource(R.string.account_terms), onClick = { onOpen(LegalPages.TERMS) }, color = muted)
    }
}
