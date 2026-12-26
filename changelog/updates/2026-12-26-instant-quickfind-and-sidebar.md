---
id: 2026-12-26-instant-quickfind-and-sidebar
date: 2026-12-26
kind: improved
platforms: [ios, mac]
version: 0.9.7
---

**Instant Quick Find (`⌘F` / `⌘O`) and lighter sidebar refreshes.** Quick Find now searches a write-invalidated in-memory index and memoized reference lookup instead of scanning SwiftData on every keystroke, materializes full task records only for the top 60 matches, avoids per-row string allocations on iPhone/iPad, and Mac sidebar refreshes short-circuit when no store write has occurred.
