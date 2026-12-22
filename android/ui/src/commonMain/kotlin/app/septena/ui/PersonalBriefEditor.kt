package app.septena.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import app.septena.core.JsonValue
import app.septena.core.RegistryCatalog
import app.septena.core.generated.RegistryActionIds
import app.septena.core.generated.RegistrySettingKeys

/** From this length on, the editor shows how much room is left (same as Apple and web). */
private const val COUNTER_FROM = 6_000
private const val FALLBACK_MAX_LENGTH = 8_000

/**
 * The account's Personal Brief (ADR 0094, docs/PERSONAL_BRIEF_SPEC.md): one plain-text field every
 * connected agent reads first. Android, Windows and Linux share it. It saves on Save, when the
 * field loses focus and when the page closes, so an edit is never lost.
 */
@Composable
fun PersonalBriefEditor(
    saved: String,
    label: String,
    placeholder: String,
    languageTag: String,
    onSave: (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    val maxLength = remember {
        (RegistryCatalog.setting(RegistrySettingKeys.PERSONAL_BRIEF)?.fields?.get("maxLength") as? JsonValue.IntegerValue)
            ?.value?.toInt() ?: FALLBACK_MAX_LENGTH
    }
    val saveTitle = remember(languageTag) {
        RegistryCatalog.actionTitle(RegistryActionIds.SETTINGS_SAVE, languageTag = languageTag).orEmpty()
    }
    var draft by remember { mutableStateOf(saved) }
    // The last text known to be saved: `saved`, or what this editor sent and sync has not returned yet.
    var committed by remember { mutableStateOf(saved) }
    var focused by remember { mutableStateOf(false) }
    val currentOnSave by rememberUpdatedState(onSave)

    fun commit() {
        if (draft == committed) return
        committed = draft
        currentOnSave(draft)
    }

    // An edit from another device replaces the text, but never an edit the person has not saved.
    LaunchedEffect(saved) {
        if (draft == committed) draft = saved
        committed = saved
    }
    DisposableEffect(Unit) { onDispose { commit() } }

    Column(modifier = modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        OutlinedTextField(
            value = draft,
            onValueChange = { draft = it.take(maxLength) },
            placeholder = { Text(placeholder) },
            minLines = 5,
            maxLines = 14,
            modifier = Modifier
                .fillMaxWidth()
                .semantics { contentDescription = label }
                .onFocusChanged { state ->
                    val lostFocus = focused && !state.isFocused
                    focused = state.isFocused
                    if (lostFocus) commit()
                },
        )
        val dirty = draft != committed
        if (dirty || draft.length > COUNTER_FROM) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    "${draft.length} / $maxLength",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                if (dirty) TextButton(onClick = { commit() }) { Text(saveTitle) }
            }
        }
    }
}
