---
id: 2026-12-26-apple-per-os-perf-round3
date: 2026-12-26
kind: improved
platforms: [ios, mac]
version: 0.9.7
---

**Faster multi-task moves, deletes, and row rendering on Mac, iPhone, and iPad.** Batch task moves commit in a single store save and notification; deleting a project or area queries only its own rows instead of scanning the full logbook; `StructureCache` resolves project/area titles in O(1) on every row; the Mac tag filter bar skips rebuilding glass pills when unchanged; and iPad toasts no longer redraw the sidebar.
