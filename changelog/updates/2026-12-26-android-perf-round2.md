---
id: 2026-12-26-android-perf-round2
date: 2026-12-26
kind: improved
platforms: [android]
version: 0.9.8
---

**Smoother Android scrolling, faster cold launch, and snappier inline typing.** Removed per-scroll-frame Compose snapshot writes in `draggableTaskRow`, skipped `AnnotatedString` and `InlineTextContent` allocations for task rows without notes, deduplicated cold-launch Android Keystore reads in `AppCredentials`, prewarmed frame-1 registry documents off the main thread, debounced inline checklist suggestion lookups while typing, and expanded the HTTP thread pool so attachment transfers never stall sync.
