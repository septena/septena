package app.septena.ui

import androidx.compose.ui.graphics.Color

/**
 * The app's one red: late or due-today deadlines, past-due reminders,
 * destructive items and errors (Material `error` too) (registry/tokens.json
 * `colors.overdueRed` / `overdueRedDark`). A softened red, not the platform
 * red (mz, 2026-11-30). Apple, web and the Android widget use the same values
 * (SeptenaCore/OverdueRed.swift, web globals.css, res/values colors.xml).
 */
fun overdueRed(isDark: Boolean): Color = if (isDark) Color(0xFFFF7A73) else Color(0xFFDE5B55)
