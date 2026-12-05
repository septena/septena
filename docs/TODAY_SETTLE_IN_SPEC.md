---
verified: 2026-12-01
owns:
  - registry/tokens.json
  - SeptenaCore/TodaySettleIn.swift
  - web/src/lib/todaySettleIn.ts
---

# Today settle-in

The first time the app opens on a calendar day (local day), the Today rows
rise and fade into place one after another. mz, 2026-12-01.

## Rules

1. **Trigger.** An app open arms the motion: launch, return from the
   background (iPhone, iPad, Android), app activation (Mac), window focus
   (Windows), page load or the tab coming back into view (web). A list
   switch never arms it.
2. **Play.** An armed gate plays when the Today list is in front and has at
   least one task row. An empty Today keeps the arm while rows load, up to
   `armMs` after the open. Any other list, or Reduce Motion, drops the arm.
3. **Budget.** Once per local day per device. The day (YYYY-MM-DD) is kept
   in device storage under `septena.ui.todaySettleInLastDay`
   (UserDefaults, SharedPreferences, localStorage, Java preferences). It is
   never synced. A storage error counts as not played.
4. **Motion.** Task rows only, in display order. Row `i` starts after
   `min(i, maxRows) * staggerMs`, rises `riseDistance` points and fades in
   over `durationMs` on `cubic-bezier(0.2, 0.8, 0.2, 1)`. Rows past
   `maxRows` start together. Headers and the page title stay in place. No
   haptic.
5. **Interruption.** A list switch puts every row in place at once.

## Tokens

`registry/tokens.json` `motion.todaySettleIn`: `staggerMs`, `durationMs`,
`maxRows`, `riseDistance`, `armMs`. Generated as
`RegistryTokens.TodaySettleInMotion` (Swift), `RegistryTodaySettleIn`
(Kotlin) and `DESIGN_TOKENS.motion.todaySettleIn` (TypeScript).

## Code

- Gate and budget: `SeptenaCore/TodaySettleIn.swift`,
  `android/ui/.../TodaySettleIn.kt`, `web/src/lib/todaySettleIn.ts`.
- iPhone and iPad: `TaskListView` (`TodaySettleInRow` on each carded row).
- Mac: `SeptaskKitTaskListController` and `KitCardRowView.playTodaySettleIn`.
- Android: `AndroidTodaySettleIn.kt`. Windows: `DesktopTodaySettleIn.kt`.
  Both draw through `TaskHomeContent(settleIn:)`.
- Web: `SeptenaApp` (Web Animations API on `.septena-settle-row-inner`).
- Windows has no Reduce Motion reader yet; it follows the completion
  motion's `animationsEnabled`.
