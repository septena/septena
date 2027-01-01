package app.septena.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.PointerEventType
import androidx.compose.ui.input.pointer.isSecondaryPressed
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.septena.core.CodeBlockSegment
import app.septena.core.CodeBlocks
import app.septena.core.CodeInlineSegment
import app.septena.core.FencedCodeBlock
import app.septena.core.JsonValue
import app.septena.core.RegistryCatalog
import app.septena.core.generated.RegistryActionIds
import app.septena.core.stringValue
import kotlinx.coroutines.delay

/** Registry-backed Copy / Copied labels for code blocks and inline code menus (issue #1918). */
object CodeCopyLabels {
    fun copy(languageTag: String): String =
        RegistryCatalog.actionTitle(RegistryActionIds.TASK_COPY, languageTag = languageTag).orEmpty()

    fun copied(languageTag: String): String {
        val copy = RegistryCatalog.document("settings").fields["copy"] as? JsonValue.ObjectValue
        val entries = (copy?.fields?.get("sync_account_status") as? JsonValue.ArrayValue)?.values.orEmpty()
        val entry = entries.firstOrNull { (it as? JsonValue.ObjectValue)?.fields?.get("id").stringValue() == "copied" }
            as? JsonValue.ObjectValue
        val english = entry?.fields?.get("label").stringValue().orEmpty()
        return if (english.isEmpty()) "" else (RegistryCatalog.localizedString(english, languageTag) ?: english)
    }

    fun inlineMenuTitle(code: String, totalCount: Int, languageTag: String): String {
        val base = copy(languageTag)
        if (totalCount <= 1) return base
        return "$base “${CodeBlocks.menuSnippet(code)}”"
    }
}

/** Crisp drawn copy icon (`content_copy` / `doc.on.doc`) matching the shared Compose glyph style. */
@Composable
fun CopySmallGlyph(tint: Color, size: Dp = 13.dp, modifier: Modifier = Modifier) {
    Canvas(modifier = modifier.size(size)) {
        val stroke = Stroke(width = 1.4.dp.toPx())
        val radius = CornerRadius(1.8.dp.toPx(), 1.8.dp.toPx())
        val w = this.size.width
        val h = this.size.height
        // Back sheet (offset top-left)
        drawRoundRect(
            color = tint.copy(alpha = 0.65f),
            topLeft = Offset(w * 0.14f, h * 0.12f),
            size = Size(w * 0.56f, h * 0.64f),
            cornerRadius = radius,
            style = stroke,
        )
        // Front sheet (offset bottom-right)
        drawRoundRect(
            color = tint,
            topLeft = Offset(w * 0.32f, h * 0.26f),
            size = Size(w * 0.56f, h * 0.64f),
            cornerRadius = radius,
            style = stroke,
        )
    }
}

/**
 * One fenced code block rendered in monospace with an optional language label
 * and a Copy button (hidden when empty / whitespace-only). Clicking Copy invokes
 * [onCopy], shows a brief Copied confirmation, and announces it via a polite
 * accessibility live region.
 */
@Composable
fun FencedCodeBlockCard(
    block: FencedCodeBlock,
    languageTag: String,
    onCopy: (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    val copyLabel = remember(languageTag) { CodeCopyLabels.copy(languageTag) }
    val copiedLabel = remember(languageTag) { CodeCopyLabels.copied(languageTag) }
    var copied by remember(block) { mutableStateOf(false) }

    LaunchedEffect(copied) {
        if (!copied) return@LaunchedEffect
        delay(1600L)
        copied = false
    }

    val shape = RoundedCornerShape(8.dp)
    val colors = MaterialTheme.colorScheme
    val showHeader = !block.language.isNullOrBlank() || block.isCopyable

    Surface(
        shape = shape,
        color = colors.surfaceVariant.copy(alpha = 0.55f),
        border = BorderStroke(1.dp, colors.outlineVariant),
        modifier = modifier.fillMaxWidth(),
    ) {
        Column(modifier = Modifier.fillMaxWidth()) {
            if (showHeader) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 10.dp, vertical = 5.dp),
                ) {
                    Text(
                        text = block.language.orEmpty(),
                        style = MaterialTheme.typography.labelSmall.copy(fontFamily = FontFamily.Monospace),
                        color = colors.onSurfaceVariant,
                        maxLines = 1,
                    )
                    if (block.isCopyable) {
                        val activeLabel = if (copied) copiedLabel else copyLabel
                        val tint = if (copied) colors.primary else colors.onSurfaceVariant
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(4.dp),
                            modifier = Modifier
                                .clip(RoundedCornerShape(6.dp))
                                .clickable(
                                    role = Role.Button,
                                    onClickLabel = activeLabel,
                                    onClick = {
                                        onCopy(block.code)
                                        copied = true
                                    },
                                )
                                .semantics {
                                    contentDescription = activeLabel
                                    if (copied) liveRegion = LiveRegionMode.Polite
                                }
                                .padding(horizontal = 6.dp, vertical = 3.dp),
                        ) {
                            if (copied) {
                                CheckmarkGlyph(tint = tint, size = 12.dp)
                            } else {
                                CopySmallGlyph(tint = tint, size = 12.dp)
                            }
                            Text(
                                text = activeLabel,
                                style = MaterialTheme.typography.labelSmall,
                                color = tint,
                            )
                        }
                    }
                }
            }
            if (block.code.isNotEmpty()) {
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .horizontalScroll(rememberScrollState())
                        .padding(
                            start = 10.dp,
                            end = 10.dp,
                            top = if (showHeader) 2.dp else 8.dp,
                            bottom = 8.dp,
                        ),
                ) {
                    Text(
                        text = block.code,
                        style = MaterialTheme.typography.bodySmall.copy(
                            fontFamily = FontFamily.Monospace,
                            lineHeight = 18.sp,
                        ),
                        color = colors.onSurface,
                    )
                }
            }
        }
    }
}

/**
 * Companion strip of copyable fenced code blocks rendered below an editable
 * notes field. Renders nothing when no copyable fenced block exists.
 * Clicking Copy does not modify stored text, move the cursor, or start an edit.
 */
@Composable
fun FencedCodeBlocksStrip(
    text: String,
    languageTag: String,
    onCopy: (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    val blocks = remember(text) { CodeBlocks.copyableFencedBlocks(text) }
    if (blocks.isEmpty()) return
    Column(
        verticalArrangement = Arrangement.spacedBy(6.dp),
        modifier = modifier.fillMaxWidth().padding(top = 6.dp),
    ) {
        blocks.forEach { block ->
            FencedCodeBlockCard(block = block, languageTag = languageTag, onCopy = onCopy)
        }
    }
}

/**
 * Renders read-only text (conversations, review notes, artifacts, questions)
 * with fenced code blocks (monospace card + Copy button) and inline code spans
 * (monospace highlight + Copy in the long-press / right-click context menu).
 * Plain text without code renders identically to a plain [Text].
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun CodeRichText(
    text: String,
    languageTag: String,
    onCopy: (String) -> Unit,
    style: TextStyle = MaterialTheme.typography.bodyMedium,
    color: Color = Color.Unspecified,
    modifier: Modifier = Modifier,
) {
    val hasCode = remember(text) { CodeBlocks.hasAnyCode(text) }
    if (!hasCode) {
        Text(text = text, style = style, color = color, modifier = modifier)
        return
    }

    val segments = remember(text) { CodeBlocks.parseBlocks(text) }
    val copiedLabel = remember(languageTag) { CodeCopyLabels.copied(languageTag) }
    var inlineCopied by remember(text) { mutableStateOf(false) }

    LaunchedEffect(inlineCopied) {
        if (!inlineCopied) return@LaunchedEffect
        delay(1600L)
        inlineCopied = false
    }

    val codeBg = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.7f)
    Column(
        verticalArrangement = Arrangement.spacedBy(6.dp),
        modifier = modifier.fillMaxWidth(),
    ) {
        segments.forEach { segment ->
            when (segment) {
                is CodeBlockSegment.Fenced -> FencedCodeBlockCard(
                    block = segment.block,
                    languageTag = languageTag,
                    onCopy = onCopy,
                )
                is CodeBlockSegment.Text -> {
                    val inlineParts = remember(segment.text) { CodeBlocks.parseInline(segment.text) }
                    val uniqueCodes = remember(segment.text) { CodeBlocks.uniqueInlineCodes(segment.text) }
                    val annotated = remember(inlineParts, codeBg) {
                        buildAnnotatedString {
                            inlineParts.forEach { part ->
                                when (part) {
                                    is CodeInlineSegment.Text -> append(part.text)
                                    is CodeInlineSegment.Code -> withStyle(
                                        SpanStyle(
                                            fontFamily = FontFamily.Monospace,
                                            background = codeBg,
                                        ),
                                    ) {
                                        append(part.code)
                                    }
                                }
                            }
                        }
                    }
                    if (uniqueCodes.isEmpty()) {
                        Text(text = annotated, style = style, color = color)
                    } else {
                        var menuOpen by remember(segment.text) { mutableStateOf(false) }
                        Box {
                            Text(
                                text = annotated,
                                style = style,
                                color = color,
                                modifier = Modifier
                                    .combinedClickable(
                                        onClick = {},
                                        onLongClick = { menuOpen = true },
                                    )
                                    .pointerInput(segment.text) {
                                        awaitPointerEventScope {
                                            while (true) {
                                                val event = awaitPointerEvent()
                                                if (event.type == PointerEventType.Press && event.buttons.isSecondaryPressed) {
                                                    menuOpen = true
                                                }
                                            }
                                        }
                                    },
                            )
                            DropdownMenu(
                                expanded = menuOpen,
                                onDismissRequest = { menuOpen = false },
                            ) {
                                uniqueCodes.forEach { code ->
                                    DropdownMenuItem(
                                        text = {
                                            Text(CodeCopyLabels.inlineMenuTitle(code, uniqueCodes.size, languageTag))
                                        },
                                        leadingIcon = {
                                            CopySmallGlyph(
                                                tint = MaterialTheme.colorScheme.onSurfaceVariant,
                                                size = 14.dp,
                                            )
                                        },
                                        onClick = {
                                            menuOpen = false
                                            onCopy(code)
                                            inlineCopied = true
                                        },
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }
        if (inlineCopied) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(4.dp),
                modifier = Modifier.semantics {
                    liveRegion = LiveRegionMode.Polite
                    contentDescription = copiedLabel
                },
            ) {
                CheckmarkGlyph(tint = MaterialTheme.colorScheme.primary, size = 12.dp)
                Text(
                    text = copiedLabel,
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.primary,
                )
            }
        }
    }
}
