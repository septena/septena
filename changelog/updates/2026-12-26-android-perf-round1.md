---
id: 2026-12-26-android-perf-round1
date: 2026-12-26
kind: improved
platforms: [android]
version: 0.9.8
---

**Faster Android navigation, inline task opening, Quick Find, and local store reads.** Enabled SQLite WAL mode, added O(1) record-by-id and done-today count caches, memoized Rust core list-membership checks and compiled validation regexes, eliminated full-Logbook scans on inline task expand and Area/Project open, debounced Quick Find without tearing down the result list per keystroke (computing membership only for the top 12 hits), and skipped full UI rebuilds after no-op background syncs.
