---
id: 2026-12-26-apple-per-os-perf-round6
date: 2026-12-26
kind: improved
platforms: [ios, mac]
version: 0.9.7
---

**Half the database writes per tap on Mac and iPhone.** Completing, reopening, cancelling, editing, or moving a task now records fade timestamps in the same store save as the edit itself instead of running a second save, sync capture, and reload notification immediately after, and Mac list actions no longer refresh the inspector twice per gesture.
