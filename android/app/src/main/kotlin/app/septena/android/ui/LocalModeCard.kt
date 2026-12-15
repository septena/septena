package app.septena.android.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.septena.android.AndroidAppGraph
import app.septena.core.JsonValue
import app.septena.core.RegistryCatalog
import app.septena.core.stringValue

// Local mode (ADR 0077, #1228): Septena with no account on this device. The full task app, offline; no sync,
// no agents, no sharing. Every change lands in the local store and the outbox, which drains after the first
// sign-in; that sign-in keeps every local row (`StarterOnSignIn`, #943).
//
// This file holds the calm card that offers a free account, as on Apple (`SeptenaLocalModeCard`) and web
// (`LocalModeCard.tsx`). The answer to every local-mode moment is an account, not a plan, so the buttons open
// the account step and never the paywall. Every word comes from `plans.json` `noAccount`.

/** No session, and no account ever signed in here. A device that held an account keeps that account's prompts. */
@Composable
internal fun rememberLocalModeOn(graph: AndroidAppGraph): Boolean {
    val signedIn by graph.credentials.signedIn.collectAsStateWithLifecycle()
    return !signedIn && graph.credentials.lastUserId() == null
}

/** The `noAccount.upsells` entry of one moment (`local_agent`, `local_device`, `local_share`): title and detail. */
private fun localModeMoment(id: String, languageTag: String): Pair<String, String>? {
    val noAccount = RegistryCatalog.document("plans").fields["noAccount"] as? JsonValue.ObjectValue
    val upsells = (noAccount?.fields?.get("upsells") as? JsonValue.ArrayValue)?.values.orEmpty()
    val entry = upsells.firstOrNull { (it as? JsonValue.ObjectValue)?.fields?.get("id").stringValue() == id }
        as? JsonValue.ObjectValue ?: return null
    return registryText(entry.fields["title"].stringValue(), languageTag) to
        registryText(entry.fields["detail"].stringValue(), languageTag)
}

/**
 * The card. [momentId] names a `noAccount.upsells` moment; null is Settings ▸ Account's own card, which sits
 * above the sign-in methods, so it has no buttons of its own.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun LocalModeCard(graph: AndroidAppGraph, languageTag: String, momentId: String?, modifier: Modifier = Modifier) {
    val moment = momentId?.let { localModeMoment(it, languageTag) }
    var presented by remember { mutableStateOf<Boolean?>(null) }
    Column(modifier = modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(
            moment?.first ?: plansText(languageTag, "noAccount", "title"),
            style = MaterialTheme.typography.titleSmall,
            fontWeight = FontWeight.SemiBold,
        )
        val lines = if (moment != null) {
            listOf(moment.second)
        } else {
            listOf("detail", "missing", "moveNote").map { plansText(languageTag, "noAccount", it) }
        }
        for (line in lines) {
            Text(line, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        if (momentId != null) {
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                Button(onClick = { presented = true }) { Text(plansText(languageTag, "noAccount", "action")) }
                TextButton(onClick = { presented = false }) { Text(plansText(languageTag, "noAccount", "signIn")) } // septena-lint:allow registry-id-literal
            }
        }
    }
    presented?.let { createAccount ->
        val signedIn by graph.credentials.signedIn.collectAsStateWithLifecycle()
        // The sheet closes once the sign-in lands: the tasks on this device have moved into the account.
        LaunchedEffect(signedIn) { if (signedIn) presented = null }
        ModalBottomSheet(
            onDismissRequest = { presented = null },
            sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        ) {
            Column(
                modifier = Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 8.dp),
            ) {
                SignInMethodsPanel(graph = graph, languageTag = languageTag, forNewAccount = createAccount)
            }
        }
    }
}
