---
id: 2026-12-26-snappy-navigation-caches
date: 2026-12-26
kind: improved
platforms: [ios, mac]
version: 0.9.7
---

**Snappier in-app navigation across Mac, iPhone, and iPad.** Switching between Today, Upcoming, Anytime, Logbook, Projects, and Areas now reads from write-invalidated in-memory task and row-decoration caches instead of re-scanning SQLite on every click, iPad reuses the live task list across filter switches instead of rebuilding it, iPhone project and area pushes resolve immediately from memory with complete first-frame badges, and Mac defers background filing-suggestion scoring until after the new list paints.
