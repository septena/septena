---
id: 2026-12-26-android-perf-round4
date: 2026-12-26
kind: improved
platforms: [android]
version: 0.9.8
---

**Eliminated Android Calendar IPC on task edits and added Area/Project `LazyColumn` slot reuse.** Keyed `TaskHomeScreen`'s calendar reload on `hiddenCalendarTitles` instead of `dataVersion` so completing or editing a task no longer re-queries Android's `CalendarContract` provider via Binder IPC, and added `contentType` across `AreasProjectsScreen`'s `LazyColumn` items for smoother scrolling inside Areas and Projects.
