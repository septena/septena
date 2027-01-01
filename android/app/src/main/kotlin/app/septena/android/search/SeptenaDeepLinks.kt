package app.septena.android.search

import app.septena.android.widgets.WidgetLaunchAction
import app.septena.core.generated.RegistryDestinationIds
import java.net.URI
import java.net.URLDecoder
import java.net.URLEncoder
import java.nio.charset.StandardCharsets

/**
 * Pure-JVM deep link builder and parser for `septena://` URLs used by AppSearch
 * launcher search results and app shortcuts (docs/SPOTLIGHT_SPEC.md, #1555).
 */
object SeptenaDeepLinks {
    const val SCHEME = "septena"

    const val HOST_TASK = "task"
    const val HOST_PROJECT = "project"
    const val HOST_AREA = "area"
    const val HOST_TODAY = "today"
    const val HOST_NEW = "new"

    const val TODAY_URI = "$SCHEME://$HOST_TODAY"
    const val NEW_TASK_URI = "$SCHEME://$HOST_NEW"

    fun taskUri(taskId: String): String = "$SCHEME://$HOST_TASK/${encodeSegment(taskId)}"

    fun projectUri(projectId: String): String = "$SCHEME://$HOST_PROJECT/${encodeSegment(projectId)}"

    fun areaUri(areaId: String): String = "$SCHEME://$HOST_AREA/${encodeSegment(areaId)}"

    /**
     * Parses a `septena://` URI into a [WidgetLaunchAction],
     * or returns null for unrecognized routes (such as `join` or `auth/callback`).
     */
    fun parse(uriString: String?): WidgetLaunchAction? {
        if (uriString.isNullOrBlank()) return null
        val uri = runCatching { URI(uriString.trim()) }.getOrNull() ?: return null
        val scheme = uri.scheme?.lowercase() ?: return null
        if (scheme != SCHEME) return null
        val host = uri.host?.lowercase() ?: return null
        val rawPath = uri.rawPath.orEmpty().trim('/')
        val segment = rawPath.substringBefore('/').takeIf { it.isNotEmpty() }?.let(::decodeSegment)?.takeIf { it.isNotBlank() }
        return when (host) {
            HOST_TASK -> segment?.let { WidgetLaunchAction.OpenTask(taskId = it, destinationId = null) }
            HOST_PROJECT -> segment?.let { WidgetLaunchAction.OpenDestination("project:$it") }
            HOST_AREA -> segment?.let { WidgetLaunchAction.OpenDestination("area:$it") }
            HOST_TODAY -> WidgetLaunchAction.OpenDestination(RegistryDestinationIds.TODAY)
            HOST_NEW -> WidgetLaunchAction.QuickAdd(today = false)
            else -> null
        }
    }

    private fun encodeSegment(value: String): String =
        URLEncoder.encode(value, StandardCharsets.UTF_8.name()).replace("+", "%20")

    private fun decodeSegment(value: String): String =
        runCatching { URLDecoder.decode(value.replace("+", "%2B"), StandardCharsets.UTF_8.name()) }
            .getOrDefault(value)
}
