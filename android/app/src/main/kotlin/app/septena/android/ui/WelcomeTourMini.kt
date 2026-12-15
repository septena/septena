package app.septena.android.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.septena.android.TourCard
import app.septena.android.TourScene
import app.septena.core.RegistryCatalog
import app.septena.core.generated.RegistryActionIds
import app.septena.core.generated.RegistryDestinationIds
import app.septena.core.generated.RegistryPromptIds
import app.septena.core.generated.RegistryRules
import app.septena.core.generated.RegistryTaskAttributeIds
import app.septena.core.stringValue
import app.septena.ui.LocalTaskRowAnatomy
import app.septena.ui.RegistryIconGlyph
import app.septena.ui.SeptenaTaskCheckbox
import app.septena.ui.TaskCardMetrics
import app.septena.ui.TaskRowPartKind
import kotlinx.coroutines.delay

// The small live view of one tour card (ADR 0087, docs/FIRST_RUN_JOURNEY_SPEC.md §3.5), as on Apple
// (`SeptenaTourMini`): a piece of the app drawn with the app's own checkbox and tokens, from the cast words the
// registry resolved. It is not interactive and reads as one element to TalkBack, labelled with the card's
// `label`. The motion plays once per show and stops under Remove animations, where the view draws its last
// frame.

/** One beat of the motion. Three beats and the last fade stay under 2.5 s. */
private const val BEAT_MS = 650L

private fun lastPhase(scene: TourScene): Int = when (scene) {
    is TourScene.InboxBand -> 1
    is TourScene.Fade, is TourScene.ProjectNotes -> 2
    is TourScene.AgentTurn -> 3
}

@Composable
internal fun TourMini(card: TourCard, languageTag: String, modifier: Modifier = Modifier) {
    val animationsOn = rememberSystemAnimationsOn()
    val last = lastPhase(card.scene)
    var phase by remember(card.id) { mutableIntStateOf(if (animationsOn) 0 else last) }
    LaunchedEffect(card.id, animationsOn) {
        if (!animationsOn) {
            phase = last
            return@LaunchedEffect
        }
        phase = 0
        for (next in 1..last) {
            delay(BEAT_MS)
            phase = next
        }
    }
    Surface(
        shape = RoundedCornerShape(12.dp),
        tonalElevation = 1.dp,
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
        modifier = modifier
            .fillMaxWidth()
            .clearAndSetSemantics { contentDescription = card.label },
    ) {
        Column(modifier = Modifier.fillMaxWidth().heightIn(min = 214.dp).padding(8.dp)) {
            when (val scene = card.scene) {
                is TourScene.InboxBand -> InboxBandScene(scene, phase, languageTag)
                is TourScene.Fade -> FadeScene(scene, phase, languageTag)
                is TourScene.AgentTurn -> AgentTurnScene(scene, phase, languageTag)
                is TourScene.ProjectNotes -> ProjectNotesScene(scene, phase, languageTag)
            }
        }
    }
}

@Composable
private fun InboxBandScene(scene: TourScene.InboxBand, phase: Int, languageTag: String) {
    MiniHeading(RegistryDestinationIds.INBOX, languageTag)
    MiniRows {
        scene.capture?.let { capture ->
            AnimatedVisibility(visible = phase >= 1, enter = fadeIn(tween(400)) + expandVertically(tween(400))) {
                MiniTaskRow(capture)
            }
        }
        for (task in scene.inbox) MiniTaskRow(task.title, proposal = task.proposal)
    }
    MiniHeading(RegistryDestinationIds.TODAY, languageTag, accent = true)
    MiniRows {
        for (title in scene.today) MiniTaskRow(title, today = true)
    }
}

@Composable
private fun FadeScene(scene: TourScene.Fade, phase: Int, languageTag: String) {
    val moved = phase >= 2
    val fading = phase >= 1
    val fadeAlpha by animateFloatAsState(
        targetValue = if (fading) RegistryRules.FADE_MIN_OPACITY.toFloat() else 1f,
        animationSpec = tween(500),
        label = "tourFadeAlpha",
    )
    MiniRows {
        MiniTaskRow(scene.before)
        AnimatedVisibility(visible = !moved, exit = fadeOut(tween(300)) + shrinkVertically(tween(300))) {
            MiniTaskRow(scene.faded, faded = fading, modifier = Modifier.alpha(fadeAlpha))
        }
        MiniTaskRow(scene.after)
    }
    AnimatedVisibility(visible = moved, enter = fadeIn(tween(400)) + expandVertically(tween(400))) {
        Column {
            MiniHeading(RegistryDestinationIds.FADED, languageTag)
            MiniRows {
                MiniTaskRow(
                    scene.faded,
                    faded = true,
                    modifier = Modifier.alpha(RegistryRules.FADE_MIN_OPACITY.toFloat()),
                )
            }
        }
    }
}

@Composable
private fun AgentTurnScene(scene: TourScene.AgentTurn, phase: Int, languageTag: String) {
    MiniRows {
        MiniTaskRow(scene.title)
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 10.dp)
                .padding(bottom = 8.dp)
                .clip(RoundedCornerShape(8.dp))
                .background(MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.5f))
                .padding(10.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Text(
                scene.question,
                style = MaterialTheme.typography.labelMedium,
                fontWeight = FontWeight.Medium,
                color = MaterialTheme.colorScheme.onSurface,
            )
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                scene.options.forEachIndexed { index, option -> MiniChip(option, filled = phase >= 1 && index == 0) }
            }
            AnimatedVisibility(visible = phase >= 2, enter = fadeIn(tween(400))) {
                Text(
                    scene.answer,
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
        AnimatedVisibility(visible = phase >= 3, enter = fadeIn(tween(400))) {
            Row(
                modifier = Modifier.fillMaxWidth().padding(horizontal = 10.dp).padding(bottom = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                val review = RegistryCatalog.destinationTitle(RegistryDestinationIds.REVIEW, languageTag).orEmpty()
                Text(
                    "$review · ${scene.artifact}",
                    style = MaterialTheme.typography.labelSmall,
                    fontWeight = FontWeight.SemiBold,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f),
                )
                MiniChip(sendBackTitle(languageTag), filled = false)
                MiniChip(
                    RegistryCatalog.actionTitle(RegistryActionIds.TASK_ACCEPT_REVIEW, languageTag = languageTag).orEmpty(),
                    filled = true,
                )
            }
        }
    }
}

@Composable
private fun ProjectNotesScene(scene: TourScene.ProjectNotes, phase: Int, languageTag: String) {
    Text(
        scene.project,
        style = MaterialTheme.typography.titleSmall,
        fontWeight = FontWeight.SemiBold,
        modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp),
    )
    val notesFill by animateColorAsState(
        targetValue = if (phase >= 1) {
            MaterialTheme.colorScheme.primary.copy(alpha = 0.16f)
        } else {
            MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.5f)
        },
        animationSpec = tween(400),
        label = "tourNotesFill",
    )
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 4.dp, vertical = 6.dp)
            .clip(RoundedCornerShape(8.dp))
            .background(notesFill)
            .padding(10.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Text(
            notesTitle(languageTag),
            style = MaterialTheme.typography.labelSmall,
            fontWeight = FontWeight.Medium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        Text(scene.notes, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurface)
    }
    MiniRows {
        for (title in scene.tasks) MiniTaskRow(title)
        scene.agentTitle?.let { MiniTaskRow(it) }
        AnimatedVisibility(visible = phase >= 2, enter = fadeIn(tween(400))) {
            Text(
                scene.say,
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(start = 38.dp, bottom = 6.dp),
            )
        }
    }
}

// MARK: Parts

@Composable
private fun MiniRows(content: @Composable ColumnScope.() -> Unit) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(8.dp))
            .background(MaterialTheme.colorScheme.surface),
        content = content,
    )
}

@Composable
private fun MiniHeading(destinationId: String, languageTag: String, accent: Boolean = false) {
    Text(
        RegistryCatalog.destinationTitle(destinationId, languageTag).orEmpty(),
        style = MaterialTheme.typography.labelSmall,
        fontWeight = FontWeight.SemiBold,
        color = if (accent) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier.padding(start = 10.dp, end = 10.dp, top = 8.dp, bottom = 4.dp),
    )
}

/** One task row of a mini view: the app's own checkbox and the title, one line. */
@Composable
private fun MiniTaskRow(
    title: String,
    modifier: Modifier = Modifier,
    proposal: Boolean = false,
    today: Boolean = false,
    faded: Boolean = false,
) {
    val anatomy = LocalTaskRowAnatomy.current
    val todayMark = anatomy.boxMark(TaskRowPartKind.BoxToday)
    val fadedMark = anatomy.boxMark(TaskRowPartKind.BoxFaded)
    val brand = MaterialTheme.colorScheme.primary
    Row(
        modifier = modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = 5.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        SeptenaTaskCheckbox(
            checked = false,
            enabled = false,
            accessibilityLabel = "",
            isDark = LocalSeptenaDarkTheme.current,
            onToggle = {},
            dashed = proposal,
            boxOpacity = if (faded) fadedMark?.boxOpacity ?: 1f else 1f,
            innerMark = if (today && todayMark?.material != null) {
                { RegistryIconGlyph(material = todayMark.material, tint = brand.copy(alpha = todayMark.opacity), size = 9.dp) }
            } else {
                null
            },
        )
        Spacer(Modifier.width(TaskCardMetrics.IconTextGap))
        Text(
            title,
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurface,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

@Composable
private fun MiniChip(text: String, filled: Boolean) {
    val brand = MaterialTheme.colorScheme.primary
    Box(
        modifier = Modifier
            .clip(CircleShape)
            .then(
                if (filled) {
                    Modifier.background(brand)
                } else {
                    Modifier.border(1.dp, MaterialTheme.colorScheme.outlineVariant, CircleShape)
                },
            )
            .padding(horizontal = 9.dp, vertical = 3.dp),
    ) {
        Text(
            text,
            style = MaterialTheme.typography.labelSmall,
            fontWeight = FontWeight.Medium,
            color = if (filled) MaterialTheme.colorScheme.onPrimary else MaterialTheme.colorScheme.onSurfaceVariant,
            maxLines = 1,
        )
    }
}

/** The send-back button's word (prompt `sendBackReview`, `confirmTitle`). */
private fun sendBackTitle(languageTag: String): String =
    registryText(RegistryCatalog.surface(RegistryPromptIds.SEND_BACK_REVIEW)?.fields?.get("confirmTitle").stringValue(), languageTag)

/** The word for a task's notes (`taskAttributes` `notes`). */
private fun notesTitle(languageTag: String): String =
    RegistryCatalog.taskAttributes(languageTag).firstOrNull { it.id == RegistryTaskAttributeIds.NOTES }?.label.orEmpty()
