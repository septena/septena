package app.septena.android.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import app.septena.ui.TaskCardMetrics

// The phone top bar (registry/surfaces.json `topBar`) as the shared app UI draws it on
// every device (docs/PLATFORM_CHROME.md rule 2): each group of buttons floats in one
// glass shape, a circle for one button and a capsule for two or more. It replaces the
// Material TopAppBar with plain icon buttons (#1268).

/** The tap target and glass height of a top-bar button. */
private val TopBarButtonSize = 40.dp

/** The gap between two glass shapes on one side. */
private val TopBarGroupGap = 8.dp

/**
 * The phone top bar row under the status bar: [leading] at the start, [trailing] at the
 * end, inset like the task cards so the glass lines up with the list.
 */
@Composable
internal fun SeptenaTopBar(
    leading: @Composable () -> Unit,
    trailing: @Composable () -> Unit,
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .statusBarsPadding()
            .padding(horizontal = TaskCardMetrics.Margin, vertical = 8.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        leading()
        trailing()
    }
}

/**
 * One side of the top bar. [groups] are the registry groups for the side (`TopBar.leading`,
 * `TopBar.trailing`); [buttons] holds a slot for each button that shows now. A group with
 * no button showing is left out, as the registry says.
 */
@Composable
internal fun TopBarSide(
    groups: List<List<String>>,
    buttons: Map<String, @Composable () -> Unit>,
) {
    Row(
        horizontalArrangement = Arrangement.spacedBy(TopBarGroupGap),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        groups.map { group -> group.filter { it in buttons } }
            .filter { it.isNotEmpty() }
            .forEach { shown ->
                TopBarGlass(shape = if (shown.size == 1) CircleShape else RoundedCornerShape(percent = 50)) {
                    Row(
                        modifier = if (shown.size == 1) Modifier else Modifier.padding(horizontal = 4.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        shown.forEach { buttons.getValue(it)() }
                    }
                }
            }
    }
}

/** One top-bar button: a round tap target with its glyph, named for screen readers. */
@Composable
internal fun TopBarButton(
    label: String,
    onClick: () -> Unit,
    glyph: @Composable () -> Unit,
) {
    Box(
        modifier = Modifier
            .size(TopBarButtonSize)
            .clip(CircleShape)
            .clickable(role = Role.Button, onClick = onClick)
            .semantics { contentDescription = label },
        contentAlignment = Alignment.Center,
    ) {
        glyph()
    }
}

/**
 * The glass behind a group: the raised surface (`surfaceContainerHigh`) at the scenes'
 * chrome opacity, a hairline rim in the ink and a soft shadow, as the scenes draw
 * `.task-round` and `.task-toolbar-pill`.
 */
@Composable
private fun TopBarGlass(shape: Shape, content: @Composable () -> Unit) {
    val isDark = LocalSeptenaDarkTheme.current
    val fill = MaterialTheme.colorScheme.surfaceContainerHigh.copy(alpha = if (isDark) 0.90f else 0.85f)
    val rim = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.16f)
    val shadow = Color.Black.copy(alpha = 0.14f)
    Box(
        modifier = Modifier
            .shadow(elevation = 6.dp, shape = shape, ambientColor = shadow, spotColor = shadow)
            .clip(shape)
            .background(fill, shape)
            .border(width = 0.5.dp, color = rim, shape = shape),
        contentAlignment = Alignment.Center,
    ) {
        content()
    }
}
