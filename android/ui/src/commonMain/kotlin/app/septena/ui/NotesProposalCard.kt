package app.septena.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.septena.core.JsonValue
import app.septena.core.NotesDiffLine
import app.septena.core.NotesProposal
import app.septena.core.PlaceNotes
import app.septena.core.RegistryCatalog
import app.septena.core.generated.RegistrySurfaceIds
import app.septena.core.stringValue

/**
 * Compact review card rendered directly above a project's or area's notes when
 * an agent has proposed a new brief via `tasks_notes_propose` (ADR 0012,
 * docs/PROJECT_NOTES_SPEC.md §6, #1024). Shared by Android and Desktop.
 */
@Composable
fun NotesProposalCard(
    proposal: NotesProposal,
    currentNotes: String,
    languageTag: String,
    isDark: Boolean,
    timeLabel: String? = null,
    enabled: Boolean = true,
    onAccept: () -> Unit,
    onReject: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val copy = remember(languageTag) { resolveProposalCopy(languageTag) }
    val diffLines = remember(currentNotes, proposal.body) {
        PlaceNotes.diffLines(currentNotes, proposal.body)
    }
    val hasLog = remember(currentNotes) { PlaceNotes.hasLog(currentNotes) }
    val heading = remember(copy.heading, proposal.agent) {
        copy.heading.replace("{agent}", proposal.displayAgent())
    }
    val why = remember(proposal.why) { proposal.why?.trim().orEmpty() }
    val colors = MaterialTheme.colorScheme
    val red = overdueRed(isDark)
    val green = if (isDark) Color(0xFF4ADE80) else Color(0xFF16A34A)

    Surface(
        shape = RoundedCornerShape(12.dp),
        color = colors.surface,
        border = BorderStroke(1.dp, colors.outlineVariant),
        modifier = modifier.fillMaxWidth(),
    ) {
        Column(
            verticalArrangement = Arrangement.spacedBy(10.dp),
            modifier = Modifier
                .fillMaxWidth()
                .padding(12.dp),
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                modifier = Modifier.fillMaxWidth(),
            ) {
                SparkleGlyph(tint = colors.primary)
                Text(
                    text = heading,
                    style = MaterialTheme.typography.labelLarge,
                    fontWeight = FontWeight.SemiBold,
                    color = colors.onSurface,
                    modifier = Modifier.weight(1f),
                )
                if (!timeLabel.isNullOrBlank()) {
                    Text(
                        text = timeLabel,
                        style = MaterialTheme.typography.labelSmall,
                        color = colors.onSurfaceVariant,
                    )
                }
            }

            if (why.isNotEmpty()) {
                Text(
                    text = why,
                    style = MaterialTheme.typography.bodyMedium,
                    color = colors.onSurface,
                )
            }

            if (diffLines.isEmpty()) {
                Text(
                    text = copy.noChanges,
                    style = MaterialTheme.typography.labelMedium,
                    color = colors.onSurfaceVariant,
                    modifier = Modifier.padding(vertical = 4.dp),
                )
            } else {
                Column(
                    verticalArrangement = Arrangement.spacedBy(2.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(max = 180.dp)
                        .clip(RoundedCornerShape(8.dp))
                        .background(colors.surfaceVariant.copy(alpha = 0.45f))
                        .verticalScroll(rememberScrollState())
                        .padding(horizontal = 8.dp, vertical = 6.dp),
                ) {
                    diffLines.forEach { line ->
                        ProposalDiffRow(
                            line = line,
                            green = green,
                            red = red,
                            primaryInk = colors.onSurface,
                            secondaryInk = colors.onSurfaceVariant,
                        )
                    }
                }
            }

            if (hasLog) {
                Text(
                    text = copy.logPreservedHint,
                    style = MaterialTheme.typography.labelSmall,
                    color = colors.onSurfaceVariant,
                )
            }

            Row(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier.fillMaxWidth(),
            ) {
                Button(
                    onClick = onAccept,
                    enabled = enabled,
                    contentPadding = PaddingValues(horizontal = 14.dp, vertical = 6.dp),
                ) {
                    Text(copy.accept, style = MaterialTheme.typography.labelLarge)
                }
                OutlinedButton(
                    onClick = onReject,
                    enabled = enabled,
                    contentPadding = PaddingValues(horizontal = 14.dp, vertical = 6.dp),
                ) {
                    Text(copy.reject, style = MaterialTheme.typography.labelLarge)
                }
                Spacer(modifier = Modifier.weight(1f))
            }
        }
    }
}

@Composable
private fun ProposalDiffRow(
    line: NotesDiffLine,
    green: Color,
    red: Color,
    primaryInk: Color,
    secondaryInk: Color,
) {
    when (line.kind) {
        NotesDiffLine.Kind.ADDED -> {
            Row(
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(4.dp))
                    .background(green.copy(alpha = 0.12f))
                    .padding(horizontal = 4.dp, vertical = 1.dp),
            ) {
                Text(
                    text = "+",
                    fontFamily = FontFamily.Monospace,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = green,
                )
                Text(
                    text = line.text.ifEmpty { " " },
                    style = MaterialTheme.typography.bodySmall,
                    color = primaryInk,
                    modifier = Modifier.weight(1f),
                )
            }
        }
        NotesDiffLine.Kind.REMOVED -> {
            Row(
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(4.dp))
                    .background(red.copy(alpha = 0.10f))
                    .padding(horizontal = 4.dp, vertical = 1.dp),
            ) {
                Text(
                    text = "−",
                    fontFamily = FontFamily.Monospace,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = red,
                )
                Text(
                    text = line.text.ifEmpty { " " },
                    style = MaterialTheme.typography.bodySmall,
                    color = secondaryInk,
                    textDecoration = TextDecoration.LineThrough,
                    modifier = Modifier.weight(1f),
                )
            }
        }
        NotesDiffLine.Kind.CONTEXT -> {
            Row(
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 4.dp),
            ) {
                Text(
                    text = " ",
                    fontFamily = FontFamily.Monospace,
                    fontSize = 12.sp,
                    color = Color.Transparent,
                )
                Text(
                    text = line.text.ifEmpty { " " },
                    style = MaterialTheme.typography.bodySmall,
                    color = secondaryInk,
                    modifier = Modifier.weight(1f),
                )
            }
        }
        NotesDiffLine.Kind.SEPARATOR -> {
            Text(
                text = line.text,
                style = MaterialTheme.typography.bodySmall,
                color = secondaryInk,
                modifier = Modifier.padding(horizontal = 14.dp, vertical = 2.dp),
            )
        }
    }
}

/** Small four-point sparkle matching Apple's `sparkles` symbol on the proposal header. */
@Composable
private fun SparkleGlyph(tint: Color) {
    Canvas(modifier = Modifier.size(14.dp)) {
        val cx = size.width * 0.5f
        val cy = size.height * 0.5f
        val r = size.minDimension * 0.48f
        val inner = r * 0.28f
        val path = Path().apply {
            moveTo(cx, cy - r)
            lineTo(cx + inner, cy - inner)
            lineTo(cx + r, cy)
            lineTo(cx + inner, cy + inner)
            lineTo(cx, cy + r)
            lineTo(cx - inner, cy + inner)
            lineTo(cx - r, cy)
            lineTo(cx - inner, cy - inner)
            close()
        }
        drawPath(path, color = tint)
    }
}

private data class NotesProposalCopy(
    val heading: String,
    val accept: String,
    val reject: String,
    val noChanges: String,
    val logPreservedHint: String,
)

private fun resolveProposalCopy(languageTag: String): NotesProposalCopy {
    val surface = RegistryCatalog.surface(RegistrySurfaceIds.PLACE_NOTES)?.fields.orEmpty()
    val proposal = (surface["proposal"] as? JsonValue.ObjectValue)?.fields.orEmpty()
    fun entry(key: String): String {
        val raw = (proposal[key] as? JsonValue.ObjectValue)?.fields?.get("title").stringValue().orEmpty()
        return RegistryCatalog.localizedString(raw, languageTag) ?: raw
    }
    return NotesProposalCopy(
        heading = entry("heading"),
        accept = entry("accept"),
        reject = entry("reject"),
        noChanges = entry("noChanges"),
        logPreservedHint = entry("logPreservedHint"),
    )
}
