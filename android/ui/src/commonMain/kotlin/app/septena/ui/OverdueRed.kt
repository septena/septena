package app.septena.ui

import androidx.compose.ui.graphics.Color

/**
 * The red for a late or due-today deadline, a past-due reminder and the
 * destructive item of the app's own row menus (registry/tokens.json
 * `colors.overdueRed` / `overdueRedDark`). A softened red, not the platform
 * red (mz, 2026-11-30). Apple, web and the Android widget use the same values
 * (SeptenaCore/OverdueRed.swift, web globals.css, res/values colors.xml).
 */
fun overdueRed(isDark: Boolean): Color = if (isDark) Color(0xFFFF7A73) else Color(0xFFDE5B55)
