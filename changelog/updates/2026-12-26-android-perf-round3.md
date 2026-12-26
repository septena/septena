---
id: 2026-12-26-android-perf-round3
date: 2026-12-26
kind: improved
platforms: [android]
version: 0.9.8
---

**Faster Android conversation evaluation, WebSocket sync frames, and `LazyColumn` slot reuse.** Memoized Rust core `TaskConversation` state checks per 15-second bucket, cached `SyncWireCodec`'s `clientOpId` regex, coalesced WebSocket frame headers and payload into a single buffered write, and added `contentType` across `TaskHomeContent`'s `LazyColumn` items so scrolling reuses composition slots across headers, agenda rows, and task cards.
