package app.septena.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SwipeToDismissBox
import androidx.compose.material3.SwipeToDismissBoxValue
import androidx.compose.material3.Text
import androidx.compose.material3.rememberSwipeToDismissBoxState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch

/**
 * The task-row swipe slots (registry/actions.json `swipeActions`, ADR 0083).
 * [leading] is the swipe from the start edge, [trailing] from the end edge; the
 * first action of each edge runs on a full swipe. Empty lists draw no swipe.
 */
data class TaskRowSwipe(
    val leading: List<TaskRowMenuAction> = emptyList(),
    val trailing: List<TaskRowMenuAction> = emptyList(),
)

/** Provided once by the host theme; every task card row reads it. */
val LocalTaskRowSwipe = staticCompositionLocalOf { TaskRowSwipe() }

/**
 * Material's [SwipeToDismissBox] around one task card row. It never removes the
 * row: a full swipe runs the edge's action and the row settles back. The row
 * leaves through its own exit when the action deletes it.
 *
 * The card is translucent, so the action colour draws only in the strip the
 * row has uncovered, not behind the card.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun TaskRowSwipeBox(
    position: TaskCardPosition,
    enabled: Boolean,
    isSelected: Boolean,
    isDark: Boolean,
    onAction: (String) -> Unit,
    /** The row's item modifier (list motion, drop targets): it stays on the outermost layout. */
    modifier: Modifier = Modifier,
    content: @Composable () -> Unit,
) {
    val swipe = LocalTaskRowSwipe.current
    val leading = swipe.leading.firstOrNull()
    val trailing = swipe.trailing.firstOrNull()
    if (!enabled || (leading == null && trailing == null)) {
        Box(modifier = modifier) { content() }
        return
    }
    val state = rememberSwipeToDismissBoxState()
    val scope = rememberCoroutineScope()
    val density = LocalDensity.current
    val red = overdueRed(isDark)
    val accent = MaterialTheme.colorScheme.primary
    SwipeToDismissBox(
        state = state,
        modifier = modifier,
        enableDismissFromStartToEnd = leading != null,
        enableDismissFromEndToStart = trailing != null,
        onDismiss = { value ->
            val action = when (value) {
                SwipeToDismissBoxValue.StartToEnd -> leading
                SwipeToDismissBoxValue.EndToStart -> trailing
                SwipeToDismissBoxValue.Settled -> null
            }
            action?.let { onAction(it.id) }
            scope.launch { state.reset() }
        },
        backgroundContent = {
            val direction = state.dismissDirection
            val action = when (direction) {
                SwipeToDismissBoxValue.StartToEnd -> leading
                SwipeToDismissBoxValue.EndToStart -> trailing
                SwipeToDismissBoxValue.Settled -> null
            }
            if (action != null) {
                val offsetPx = runCatching { state.requireOffset() }.getOrDefault(0f)
                val uncovered = with(density) { kotlin.math.abs(offsetPx).toDp() } - TaskCardMetrics.Margin
                if (uncovered > 0.dp) {
                    val fill = if (action.isDestructive) red else accent
                    // On a selected row an action with a remove title reads it (Select reads Deselect).
                    val title = if (isSelected) action.selectedTitle ?: action.title else action.title
                    val fromStart = direction == SwipeToDismissBoxValue.StartToEnd
                    Box(modifier = Modifier.fillMaxSize()) {
                        Row(
                            modifier = Modifier
                                .align(if (fromStart) Alignment.CenterStart else Alignment.CenterEnd)
                                .padding(horizontal = TaskCardMetrics.Margin)
                                .padding(bottom = position.trailingGap)
                                .width(uncovered)
                                .fillMaxHeight()
                                .clip(position.shape())
                                .background(fill)
                                .padding(horizontal = 16.dp),
                            horizontalArrangement = if (fromStart) Arrangement.Start else Arrangement.End,
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            TaskMenuActionGlyph(icon = action.icon, tint = Color.White, isStarFilled = false, size = 18.dp)
                            Spacer(modifier = Modifier.width(6.dp))
                            Text(text = title, color = Color.White, fontSize = 14.sp, maxLines = 1)
                        }
                    }
                }
            }
        },
    ) {
        content()
    }
}
