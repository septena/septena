package app.septena.android.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withLink
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.septena.android.AndroidAppGraph
import app.septena.core.JsonValue
import app.septena.core.RegistryCatalog
import app.septena.core.stringValue
import app.septena.transport.BetaStatus
import app.septena.transport.SeptenaBetaClient
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

// The beta (docs/BETA_ONBOARDING_SPEC.md §7, ADR 0079 and its amendment 1), as on web (BetaCard.tsx): a card
// at the top of Today that holds the checklist. The checklist is never a project in the tester's list. Not now
// closes the card; Settings ▸ Beta ▸ Checklist brings it back. The card's words come from `GET /v1/beta`; the
// items' words come from registry/beta.json and their state (used, ticked) from the server. A non-member shows
// nothing. Writes are optimistic: a failed tick says so in the card and the state is read again.

/** The state of the last read of `GET /v1/beta`. */
internal enum class BetaLoad { Loading, Ready, Failed }

/**
 * The tester's beta state. [state] is null for a non-tester, a signed-out app or a read that never answered.
 * A failed read keeps the last answer and sets [load] to [BetaLoad.Failed], so the checklist offers Try again.
 */
internal class BetaModel(
    private val client: SeptenaBetaClient,
    private val scope: CoroutineScope,
) {
    private val _state = MutableStateFlow<BetaStatus?>(null)
    val state: StateFlow<BetaStatus?> = _state.asStateFlow()
    private val _load = MutableStateFlow(BetaLoad.Loading)
    val load: StateFlow<BetaLoad> = _load.asStateFlow()
    private val _tickFailed = MutableStateFlow(false)
    val tickFailed: StateFlow<Boolean> = _tickFailed.asStateFlow()
    private val _restoreFailed = MutableStateFlow(false)
    val restoreFailed: StateFlow<Boolean> = _restoreFailed.asStateFlow()

    /** Reads the beta state again. Today and Settings call it when they open; Try again calls it too. */
    fun refresh(signedIn: Boolean) {
        if (!signedIn) {
            _state.value = null
            _load.value = BetaLoad.Loading
            return
        }
        if (_state.value == null) _load.value = BetaLoad.Loading
        _tickFailed.value = false
        scope.launch(Dispatchers.IO) { read(keep = false) }
    }

    /**
     * Reads the beta state and waits for the answer, at most [timeoutMs]. The first run asks it
     * right after sign-in to pick the beta screen. A failure or a timeout answers null.
     */
    suspend fun refreshAndWait(signedIn: Boolean, timeoutMs: Long = 8_000L): BetaStatus? {
        if (!signedIn) {
            _state.value = null
            return null
        }
        val status = withContext(Dispatchers.IO) {
            runCatching { withTimeoutOrNull(timeoutMs) { client.status() } }.getOrNull()
        }
        _state.value = status
        _load.value = if (status != null) BetaLoad.Ready else BetaLoad.Failed
        return status
    }

    /** `keep`: a read after a failed write keeps the rows on screen and never shows Failed. */
    private suspend fun read(keep: Boolean) {
        runCatching { withTimeoutOrNull(READ_TIMEOUT_MS) { client.status() } ?: error("timeout") }
            .onSuccess {
                _state.value = it
                _load.value = BetaLoad.Ready
            }
            .onFailure { if (!keep) _load.value = BetaLoad.Failed }
    }

    fun dismissCard() {
        if (_state.value == null) return
        _state.update { it?.copy(cardDismissedAtMs = System.currentTimeMillis()) }
        scope.launch(Dispatchers.IO) {
            if (runCatching { client.dismissCard() }.isFailure) read(keep = true)
        }
    }

    /** Settings ▸ Beta ▸ Show on Today. A refused write closes the card again and says so. */
    fun restoreCard() {
        val before = _state.value ?: return
        _state.update { it?.copy(cardDismissedAtMs = null) }
        _restoreFailed.value = false
        scope.launch(Dispatchers.IO) {
            val ok = runCatching { withTimeoutOrNull(READ_TIMEOUT_MS) { client.restoreCard() } != null }.getOrDefault(false)
            if (!ok) {
                _state.update { it?.copy(cardDismissedAtMs = before.cardDismissedAtMs ?: System.currentTimeMillis()) }
                _restoreFailed.value = true
            }
        }
    }

    /** Ticks or unticks one checklist item by hand. */
    fun setTick(item: String, ticked: Boolean) {
        _state.update { status ->
            status?.copy(items = status.items.map { if (it.id == item) it.copy(ticked = ticked) else it })
        }
        _tickFailed.value = false
        scope.launch(Dispatchers.IO) {
            val ok = runCatching { withTimeoutOrNull(READ_TIMEOUT_MS) { client.setTick(item, ticked) } != null }.getOrDefault(false)
            if (!ok) {
                _tickFailed.value = true
                read(keep = true)
            }
        }
    }

    private companion object {
        /** A call that takes longer than this counts as failed (web: BETA_TIMEOUT_MS). */
        const val READ_TIMEOUT_MS = 10_000L
    }
}

/** The words and items of registry/beta.json. English only: the beta is English. */
private object BetaRegistry {
    private val document by lazy { RegistryCatalog.document("beta").fields }

    fun copy(key: String): String =
        (document["copy"] as? JsonValue.ObjectValue)?.fields?.get(key).stringValue().orEmpty()

    fun page(key: String): String =
        (document["page"] as? JsonValue.ObjectValue)?.fields?.get(key).stringValue().orEmpty()

    /** Item id to (title with Markdown links, try line). */
    val items: Map<String, Pair<String, String>> by lazy {
        (document["items"] as? JsonValue.ArrayValue)?.values.orEmpty().mapNotNull { raw ->
            val f = (raw as? JsonValue.ObjectValue)?.fields ?: return@mapNotNull null
            val id = f["id"].stringValue() ?: return@mapNotNull null
            id to (f["title"].stringValue().orEmpty() to f["try"].stringValue().orEmpty())
        }.toMap()
    }
}

private const val SITE = "https://septena.app"
private val MARKDOWN_LINK = Regex("""\[([^\]]+)\]\(([^)]+)\)""")

/** A registry title with Markdown links ([Do](/workflows/do)) as text with links to septena.app. */
private fun titleWithLinks(title: String): AnnotatedString {
    val style = TextLinkStyles(SpanStyle(textDecoration = TextDecoration.Underline))
    return buildAnnotatedString {
        var last = 0
        for (match in MARKDOWN_LINK.findAll(title)) {
            append(title.substring(last, match.range.first))
            val (label, href) = match.destructured
            withLink(LinkAnnotation.Url(if (href.startsWith("/")) SITE + href else href, style)) { append(label) }
            last = match.range.last + 1
        }
        append(title.substring(last))
    }
}

private fun plainTitle(title: String): String = title.replace(MARKDOWN_LINK, "$1")

/**
 * Today: the beta card (`cardTitle`, `cardBody`) with the checklist inside. Its toggle (`cardOpen`,
 * `cardHidePage`) grows the checklist open and shut; Not now closes the card until Settings ▸ Beta
 * brings it back.
 */
@Composable
internal fun BetaTodayCard(
    graph: AndroidAppGraph,
    isDark: Boolean,
    hasActiveTexture: Boolean,
    modifier: Modifier = Modifier,
) {
    val beta by graph.beta.state.collectAsStateWithLifecycle()
    var open by rememberSaveable { mutableStateOf(false) }
    val status = beta ?: return
    if (status.cardDismissedAtMs != null) return
    FadeSweepBannerCard(
        title = status.text("cardTitle"),
        message = status.text("cardBody"),
        reviewLabel = if (open) BetaRegistry.copy("cardHidePage") else status.text("cardOpen"),
        dismissLabel = status.text("cardDismiss"),
        isDark = isDark,
        hasActiveTexture = hasActiveTexture,
        onReview = { open = !open },
        onDismiss = graph.beta::dismissCard,
        modifier = modifier,
        footer = {
            AnimatedVisibility(
                visible = open,
                enter = expandVertically() + fadeIn(),
                exit = shrinkVertically() + fadeOut(),
            ) {
                Column {
                    HorizontalDivider()
                    BetaChecklist(graph)
                }
            }
        },
    )
}

/**
 * The checklist inside the Today card: one row per item the server lists, in registry order. An item reads
 * as done when the tester ticked it or the server measured that they used that part of the app.
 */
@Composable
private fun BetaChecklist(graph: AndroidAppGraph) {
    val beta by graph.beta.state.collectAsStateWithLifecycle()
    val load by graph.beta.load.collectAsStateWithLifecycle()
    val tickFailed by graph.beta.tickFailed.collectAsStateWithLifecycle()
    val signedIn by graph.credentials.signedIn.collectAsStateWithLifecycle()
    val status = beta
    when {
        load == BetaLoad.Loading && status == null -> Row(
            modifier = Modifier.padding(vertical = 12.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            CircularProgressIndicator(modifier = Modifier.size(14.dp), strokeWidth = 2.dp)
            Text(BetaRegistry.page("loading"), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        load == BetaLoad.Failed -> Row(
            modifier = Modifier.padding(vertical = 12.dp),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                BetaRegistry.page("failed"),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.weight(1f),
            )
            FilledTonalButton(onClick = { graph.beta.refresh(signedIn) }) { Text(BetaRegistry.page("retry")) }
        }
        status == null || status.items.isEmpty() -> Unit
        else -> Column(modifier = Modifier.padding(vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(BetaRegistry.page("intro"), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            if (tickFailed) {
                Text(BetaRegistry.page("tickFailed"), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error)
            }
            status.items.forEach { item ->
                val (title, tryLine) = BetaRegistry.items[item.id] ?: return@forEach
                Row(
                    modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
                    verticalAlignment = Alignment.Top,
                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    Checkbox(
                        checked = item.done,
                        onCheckedChange = { graph.beta.setTick(item.id, !item.ticked) },
                        modifier = Modifier.semantics { contentDescription = plainTitle(title) },
                    )
                    Column(modifier = Modifier.padding(top = 12.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text(
                            titleWithLinks(title),
                            style = MaterialTheme.typography.bodyMedium,
                            color = if (item.done) MaterialTheme.colorScheme.onSurfaceVariant else MaterialTheme.colorScheme.onSurface,
                        )
                        Text(tryLine, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        if (item.didAtMs != null) {
                            Text(BetaRegistry.page("used"), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                    }
                }
            }
        }
    }
}

/**
 * Settings ▸ Beta ▸ Checklist (settings surface `beta_checklist`): the checklist sits on Today, so this row
 * only brings a closed card back (`page.restore`).
 */
@Composable
internal fun BetaChecklistRestoreRow(label: String?, detail: String?, graph: AndroidAppGraph) {
    val beta by graph.beta.state.collectAsStateWithLifecycle()
    val restoreFailed by graph.beta.restoreFailed.collectAsStateWithLifecycle()
    val status = beta ?: return
    ListItem(
        headlineContent = { label?.let { Text(it) } },
        supportingContent = {
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                detail?.let { Text(it) }
                if (restoreFailed) Text(BetaRegistry.page("restoreFailed"), color = MaterialTheme.colorScheme.error)
            }
        },
        trailingContent = if (status.cardDismissedAtMs != null) {
            { FilledTonalButton(onClick = graph.beta::restoreCard) { Text(BetaRegistry.page("restore")) } }
        } else {
            null
        },
    )
}
