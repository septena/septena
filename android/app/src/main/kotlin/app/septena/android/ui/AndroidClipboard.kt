package app.septena.android.ui

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.os.Build
import android.view.View
import app.septena.ui.CodeCopyLabels

/**
 * Copies [text] to the Android clipboard and announces confirmation to TalkBack
 * (issue #1918).
 */
internal fun copyCodeToClipboard(
    context: Context,
    view: View?,
    text: String,
    languageTag: String,
) {
    if (text.isEmpty()) return
    val clipboard = context.getSystemService(ClipboardManager::class.java) ?: return
    clipboard.setPrimaryClip(ClipData.newPlainText("code", text))
    val copied = CodeCopyLabels.copied(languageTag)
    if (view != null && Build.VERSION.SDK_INT < Build.VERSION_CODES.BAKLAVA) {
        @Suppress("DEPRECATION")
        view.announceForAccessibility(copied)
    }
}
