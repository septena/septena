---
id: 2026-12-26-apple-per-os-perf-round5
date: 2026-12-26
kind: improved
platforms: [ios, mac]
version: 0.9.7
---

**Faster foreground sync, lighter row rendering on iPhone, and smoother typing on Mac.** Foreground sync reconciles skip already-synced logbook rows and pull pages batch-fetch tasks in one query; iPhone task rows stop allocating empty `AnyView` wrappers for inactive badges and reliably coalesce sidebar reloads; and Mac typing avoids full text-view repaints on every keystroke while calendar cells skip unnecessary timers.
