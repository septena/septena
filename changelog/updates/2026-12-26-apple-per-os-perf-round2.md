---
id: 2026-12-26-apple-per-os-perf-round2
date: 2026-12-26
kind: improved
platforms: [ios, mac]
version: 0.9.7
---

**Even snappier reloads, scrolling, and sidebar updates on Mac and iPhone.** Calendar event reads are cached in memory until EventKit reports a change; the Mac sidebar skips full outline reloads when nothing changed, pools tag chips, and caches SF Symbols; iPhone skips hidden iPad keyboard-shortcut builders and per-render JSON decoding; and sync diffs avoid redundant string and JSON work.
