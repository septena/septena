---
id: 2026-12-26-1662-mcp-read-attachments
date: 2026-12-26
kind: new
platforms: [ios, mac, web, android, windows, linux]
version: 0.9.7
feature: task.attachments
---

**Connected agents can now read files attached to your tasks.** When you attach a screenshot, document, or note to a task and it has synced, an agent can read it via `tasks_attachment_get` (up to 10 MB) instead of asking you to paste it again. Reading stops automatically while agents are paused, and files that haven't uploaded yet stay local until they sync.
