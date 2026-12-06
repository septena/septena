---
id: 2026-12-02-connect-two-tabs
date: 2026-12-02
kind: fixed
platforms: [web]
version: 0.9.1
---

**Connecting Claude works with two connect pages open.** Opening Connect a second time used to break the first page: it waited on the wrong code until it expired. Each connect page now keeps its own code. When your browser blocks cookies or you opened Connect in another tab, the page now says so.
