---
verified: 2026-12-23
owns:
  - registry/entities.json
  - backend/src/shadow/mcp.ts
  - backend/src/shadow/notes.ts
---

# Personal Brief ("Compass") — spec

**Status:** Accepted direction 2026-12-15 ([ADR 0094](adr/0094-personal-brief-and-turn-based-review.md)). Tracks #1751.

## 1. What it is

One plain-text document per account that sits above Area and Project notes. It holds the person's current focus, values, and ground rules for their agents (for example: how they want agents to ask questions, what matters this season, what to leave alone).

- **One field, plain Markdown.** No structured sub-forms, no rule builder, no rigid methodology fields (ADR 0094 schema guardrail).
- **Optional.** An empty brief adds zero chrome to `Today` or onboarding.
- **Yours alone.** Stored in the user's private store, synced across devices, exported in JSON backup, and deleted with the account.

## 2. How agents read and set it (MCP)

- `tasks_orientation` includes `personalBrief` (string or `null`) at the top of its payload, ahead of areas and projects.
- While the Personal Brief is empty, an agent may write it with `tasks_personal_brief_write` after confirming the text with the user.
- Once the Personal Brief has text, it is the user's: `TaskStore` refuses any agent overwrite with `brief_is_users`, so agents never overwrite an existing Personal Brief directly.
- Every connected agent (Claude, ChatGPT, Codex, Gemini, CLI) receives the exact same brief on orientation, breaking per-vendor memory lock-in.

## 3. Where it lives in the app

- **Settings ▸ AI & Agents ▸ Personal Brief** (also reachable from the Weekly Review / Chapter reflection sheet).
- Single clean text editor with a quiet hint: *"What your agents should know before they act: your current focus, preferences, and ground rules."*
- Size ceiling: 8,000 characters (consistent with concise orientation payloads and `registry/entities.json`).

## 4. Reflection lens for Weekly Chapters (ADR 0070)

During the weekly review, if the user has a Personal Brief, the reflection summary may gently juxtapose what the week's completed/let-go chapters actually held against what the brief names — **reflecting before advising; imbalance is information, not failure.** Never score, grade, or shame.

## 5. Rollout

1. **Backend + MCP** (shipped 2026-12-15)**:** Add `personalBrief` field to account settings/store (`GET`/`PATCH`), include in `tasks_orientation`, and add `personalBrief` to JSON export/import.
2. **Clients:** the Personal Brief editor in Settings ▸ Agents on every platform. Shipped: Apple and web 2026-12-15, Android, Windows and Linux 2026-12-22 (one shared editor, `android/ui` `PersonalBriefEditor.kt`).
3. **Weekly Chapters:** Surface optional reflection link when a Personal Brief is present. Ships with the weekly journal (#1005).
